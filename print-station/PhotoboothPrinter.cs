// Photobooth Printer: receives photos from the tablet over the local network and
// prints them silently on a printer connected to this computer.
// Built with the C# compiler that ships with Windows (see build.cmd), so it is
// limited to C# 5 syntax and needs nothing installed.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Photobooth Printer")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace PhotoboothPrinter
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            // Test options: --local (this computer only), --port N, --data DIR, --test-output DIR (print to files).
            var options = new Options();
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--local") options.LocalOnly = true;
                else if (args[i] == "--port" && i + 1 < args.Length) options.Port = int.Parse(args[++i]);
                else if (args[i] == "--data" && i + 1 < args.Length) options.DataDir = args[++i];
                else if (args[i] == "--test-output" && i + 1 < args.Length) options.TestOutput = args[++i];
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(options));
        }
    }

    class Options
    {
        public int Port = 8443;
        public bool LocalOnly;
        public string TestOutput;
        public string DataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PhotoboothPrinter");
    }

    /// <summary>Choices remembered between runs, stored as key=value lines.</summary>
    class Config
    {
        readonly string path;
        readonly object gate = new object();
        readonly Dictionary<string, string> values = new Dictionary<string, string>();

        public Config(string dir)
        {
            Directory.CreateDirectory(dir);
            path = Path.Combine(dir, "settings.txt");
            if (File.Exists(path))
                foreach (var line in File.ReadAllLines(path))
                {
                    int eq = line.IndexOf('=');
                    if (eq > 0) values[line.Substring(0, eq)] = line.Substring(eq + 1);
                }
            if (Get("code", "").Length != 6) NewCode();
        }

        public string Get(string key, string fallback)
        {
            lock (gate)
            {
                string v;
                return values.TryGetValue(key, out v) ? v : fallback;
            }
        }

        public void Set(string key, string value)
        {
            lock (gate)
            {
                values[key] = value;
                File.WriteAllLines(path, values.Select(p => p.Key + "=" + p.Value).ToArray());
            }
        }

        public void NewCode()
        {
            var bytes = new byte[4];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            Set("code", (BitConverter.ToUInt32(bytes, 0) % 1000000).ToString("D6"));
        }

        public string Code { get { return Get("code", ""); } }
        public string Printer { get { return Get("printer", ""); } }
        public string Paper { get { return Get("paper", ""); } }
        public bool ActualSize { get { return Get("size", "fit") == "actual"; } }
    }

    class PrintResult
    {
        public bool Ok;
        public string Message = "";
    }

    class PhotoPrinter
    {
        public const string Custom4R = "4×6 in / 4R (custom)";
        readonly Config config;
        readonly Options options;
        readonly object gate = new object();
        readonly Dictionary<string, PrintResult> done = new Dictionary<string, PrintResult>();
        readonly Queue<string> order = new Queue<string>();

        public PhotoPrinter(Config config, Options options)
        {
            this.config = config;
            this.options = options;
        }

        /// <summary>Print once per job id: a repeated request (the tablet retrying) returns the first result.</summary>
        public PrintResult Print(string jobId, byte[] data, int copies, double widthIn, double heightIn)
        {
            lock (gate)
            {
                PrintResult result;
                if (done.TryGetValue(jobId, out result)) return result;
                try
                {
                    using (var stream = new MemoryStream(data))
                    using (var image = Image.FromStream(stream))
                        result = PrintImage(image, copies, widthIn, heightIn);
                }
                catch (ArgumentException)
                {
                    return new PrintResult { Message = "The laptop could not read the photo." };
                }
                catch (Exception e)
                {
                    return new PrintResult { Message = "The laptop could not print: " + e.Message };
                }
                if (result.Ok)
                {
                    done[jobId] = result;
                    order.Enqueue(jobId);
                    if (order.Count > 500) done.Remove(order.Dequeue());
                }
                return result;
            }
        }

        PrintResult PrintImage(Image source, int copies, double widthIn, double heightIn)
        {
            using (var doc = new PrintDocument())
            {
                if (config.Printer.Length > 0) doc.PrinterSettings.PrinterName = config.Printer;
                if (!doc.PrinterSettings.IsValid)
                    return new PrintResult { Message = "Choose a printer in the Photobooth Printer window on the laptop." };
                doc.DocumentName = "Photobooth photo";
                doc.PrintController = new StandardPrintController(); // no progress window
                var paper = FindPaper(doc.PrinterSettings, config.Paper);
                if (paper != null) doc.DefaultPageSettings.PaperSize = paper;
                doc.DefaultPageSettings.Landscape = false;
                if (options.TestOutput == null && !Supports4R(doc.PrinterSettings, config.Paper))
                    return new PrintResult { Message = No4R };
                if (options.TestOutput != null)
                {
                    doc.PrinterSettings.PrintToFile = true;
                    doc.PrinterSettings.PrintFileName =
                        Path.Combine(options.TestOutput, DateTime.Now.ToString("HHmmssfff") + ".pdf");
                }
                using (var image = new Bitmap(source))
                {
                    int remaining = copies;
                    bool actual = config.ActualSize;
                    doc.PrintPage += delegate(object s, PrintPageEventArgs e)
                    {
                        Draw(e, image, actual, widthIn, heightIn);
                        e.HasMorePages = --remaining > 0;
                    };
                    doc.Print();
                }
                string warning = PrinterWarning(doc.PrinterSettings.PrinterName);
                return new PrintResult { Ok = true, Message = warning };
            }
        }

        /// <summary>Draw upright on the sheet, turning the photo if the paper has the other orientation.</summary>
        static void Draw(PrintPageEventArgs e, Bitmap image, bool actual, double widthIn, double heightIn)
        {
            // Hundredths of an inch; the drawing origin is the corner of the printable area.
            RectangleF area = e.PageSettings.PrintableArea;
            bool turn = (image.Width > image.Height) != (area.Width > area.Height) && image.Width != image.Height;
            if (turn) image.RotateFlip(RotateFlipType.Rotate90FlipNone);
            float scale = Math.Min(area.Width / image.Width, area.Height / image.Height);
            if (actual && widthIn > 0 && heightIn > 0)
            {
                float wanted = (float)(Math.Max(widthIn, heightIn) * 100 / Math.Max(image.Width, image.Height));
                scale = Math.Min(scale, wanted);
            }
            float w = image.Width * scale, h = image.Height * scale;
            e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            e.Graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            e.Graphics.DrawImage(image, (area.Width - w) / 2, (area.Height - h) / 2, w, h);
            // The same bitmap is drawn again for further copies.
            if (turn) image.RotateFlip(RotateFlipType.Rotate270FlipNone);
        }

        public const string No4R =
            "The printer driver on the laptop can't use 4×6 paper. Install the driver from Epson's website, or choose another paper size.";

        /// <summary>Basic drivers silently replace 4x6 with Letter, which wastes photo paper. Asks the driver what it would do.</summary>
        public static bool Supports4R(PrinterSettings printer, string paper)
        {
            if (paper != Custom4R) return true;
            var page = new PageSettings(printer) { PaperSize = FindPaper(printer, paper), Landscape = false };
            RectangleF area = page.PrintableArea;
            return area.Width <= 420 && area.Height <= 620;
        }

        public static PaperSize FindPaper(PrinterSettings printer, string name)
        {
            if (name == Custom4R)
            {
                // Drivers handle their own 4x6 better than a made-up size.
                foreach (PaperSize p in printer.PaperSizes)
                    if (Math.Abs(p.Width - 400) <= 5 && Math.Abs(p.Height - 600) <= 5) return p;
                return new PaperSize("Photobooth 4x6", 400, 600);
            }
            foreach (PaperSize p in printer.PaperSizes)
                if (p.PaperName == name) return p;
            return null; // the printer's default
        }

        /// <summary>Windows queues photos for a switched-off printer, so say so instead of looking successful.</summary>
        public static string PrinterWarning(string name)
        {
            try
            {
                string query = "SELECT WorkOffline, DetectedErrorState, PrinterState FROM Win32_Printer WHERE Name='" +
                    name.Replace("\\", "\\\\").Replace("'", "\\'") + "'";
                using (var search = new ManagementObjectSearcher(query))
                using (var found = search.Get())
                    foreach (ManagementObject p in found)
                        using (p)
                        {
                            if (p["WorkOffline"] is bool && (bool)p["WorkOffline"])
                                return "The printer looks switched off or unplugged. Photos wait on the laptop until it is back.";
                            int state = Convert.ToInt32(p["DetectedErrorState"] ?? 0);
                            long flags = Convert.ToInt64(p["PrinterState"] ?? 0); // PRINTER_STATUS_* bits
                            if (state == 4 || (flags & 0x10) != 0) return "The printer is out of paper.";
                            if (state == 6 || (flags & 0x40000) != 0) return "The printer is out of ink.";
                            if (state == 7 || (flags & 0x400000) != 0) return "The printer cover is open.";
                            if (state == 8 || (flags & 0x8) != 0) return "The printer has a paper jam.";
                            if ((flags & 0x80) != 0) return "The printer looks switched off or unplugged.";
                            if ((flags & 0x100042) != 0)
                                return "The printer has stopped with an error. Check its paper and lights. Photos wait until it is fixed.";
                        }
            }
            catch (Exception)
            {
                // Status is a courtesy only; printing itself has its own errors.
            }
            return "";
        }
    }

    /// <summary>Minimal web server: plain HTTP and HTTPS on one port.</summary>
    class Server
    {
        const int MaxBody = 40 * 1024 * 1024;
        static readonly string[] AllowedOrigins = { "https://yrmfernandez.github.io" };
        readonly Options options;
        readonly Config config;
        readonly PhotoPrinter printer;
        readonly Action<string> log;
        readonly X509Certificate2 certificate;
        readonly string appDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
        readonly SemaphoreSlim slots = new SemaphoreSlim(16);
        readonly object guessGate = new object();
        int wrongCodes;
        DateTime blockedUntil = DateTime.MinValue;

        public Server(Options options, Config config, PhotoPrinter printer, Action<string> log)
        {
            this.options = options;
            this.config = config;
            this.printer = printer;
            this.log = log;
            certificate = LoadCertificate(options.DataDir);
        }

        public void Start()
        {
            var listener = new TcpListener(options.LocalOnly ? IPAddress.Loopback : IPAddress.Any, options.Port);
            listener.Start();
            var thread = new Thread(delegate()
            {
                while (true)
                {
                    TcpClient client;
                    try { client = listener.AcceptTcpClient(); }
                    catch (SocketException) { continue; }
                    if (!slots.Wait(0)) { client.Close(); continue; }
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        try { Serve(client); }
                        catch (Exception) { /* dropped connection or refused certificate */ }
                        finally { client.Close(); slots.Release(); }
                    });
                }
            });
            thread.IsBackground = true;
            thread.Start();
        }

        void Serve(TcpClient client)
        {
            client.ReceiveTimeout = client.SendTimeout = 20000;
            client.NoDelay = true;
            Stream stream = client.GetStream();
            var first = new byte[1];
            if (client.Client.Receive(first, SocketFlags.Peek) == 0) return;
            if (first[0] == 0x16) // TLS handshake
            {
                var tls = new SslStream(stream, false);
                tls.AuthenticateAsServer(certificate, false, SslProtocols.Tls12, false);
                stream = tls;
            }
            using (stream) Handle(stream);
        }

        class Request
        {
            public string Method, Path;
            public Dictionary<string, string> Query = new Dictionary<string, string>();
            public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public string Header(string name)
            {
                string v;
                return Headers.TryGetValue(name, out v) ? v : "";
            }
            public double Number(string name)
            {
                string v;
                double n;
                return Query.TryGetValue(name, out v) &&
                    double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out n) ? n : 0;
            }
        }

        static string ReadLine(Stream s)
        {
            var sb = new StringBuilder();
            for (int b; (b = s.ReadByte()) >= 0 && b != '\n';)
            {
                if (sb.Length > 8192) throw new InvalidDataException();
                if (b != '\r') sb.Append((char)b);
            }
            return sb.ToString();
        }

        static Request ReadRequest(Stream s)
        {
            var parts = ReadLine(s).Split(' ');
            if (parts.Length < 3) return null;
            var r = new Request { Method = parts[0] };
            int q = parts[1].IndexOf('?');
            r.Path = Uri.UnescapeDataString(q < 0 ? parts[1] : parts[1].Substring(0, q));
            if (q >= 0)
                foreach (var pair in parts[1].Substring(q + 1).Split('&'))
                {
                    int eq = pair.IndexOf('=');
                    if (eq > 0) r.Query[pair.Substring(0, eq)] = Uri.UnescapeDataString(pair.Substring(eq + 1));
                }
            for (int i = 0; i < 100; i++)
            {
                string line = ReadLine(s);
                if (line.Length == 0) return r;
                int colon = line.IndexOf(':');
                if (colon > 0) r.Headers[line.Substring(0, colon).Trim()] = line.Substring(colon + 1).Trim();
            }
            return null;
        }

        void Handle(Stream s)
        {
            var r = ReadRequest(s);
            if (r == null) return;
            string origin = r.Header("Origin");
            Uri from;
            bool sameSite = Uri.TryCreate(origin, UriKind.Absolute, out from) && from.Authority == r.Header("Host");
            bool allowed = origin.Length == 0 || sameSite || AllowedOrigins.Contains(origin) ||
                (options.LocalOnly && from != null && from.IsLoopback);
            string cors = origin.Length > 0 && allowed
                ? "Access-Control-Allow-Origin: " + origin + "\r\nVary: Origin\r\n" +
                  "Access-Control-Allow-Methods: GET, POST\r\nAccess-Control-Allow-Headers: X-Booth-Code, Content-Type\r\n" +
                  "Access-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n"
                : "";

            if (!allowed) { SendJson(s, 403, false, "This website may not use the printer.", cors); return; }
            if (r.Method == "OPTIONS") { Send(s, 204, "text/plain", new byte[0], cors); return; }
            if (r.Method == "GET" && r.Path == "/")
            {
                Send(s, 200, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(
                    "<!doctype html><meta name=viewport content='width=device-width'><title>Photobooth Printer</title>" +
                    "<body style='font:20px system-ui;margin:3em auto;max-width:30em;padding:0 1em'>" +
                    "<h1>The tablet can reach the laptop</h1><p>Go back to the Photobooth app and tap <b>Test connection</b>.</p>" +
                    (Directory.Exists(appDir)
                        ? "<p>If the test still fails there, you can <a href='/app/'>use the booth from the laptop</a> instead. " +
                          "It keeps its own designs and events, so bring them over with Export and Import backup.</p>"
                        : "")), "");
                return;
            }
            if (r.Method == "GET" && (r.Path == "/app" || r.Path.StartsWith("/app/"))) { SendAppFile(s, r.Path); return; }

            string refusal = CheckCode(r.Header("X-Booth-Code"));
            if (refusal != null) { SendJson(s, 401, false, refusal, cors); return; }

            if (r.Method == "GET" && r.Path == "/status")
            {
                string name = config.Printer;
                SendJson(s, 200, name.Length > 0, name.Length > 0
                    ? (name + ". " + PhotoPrinter.PrinterWarning(name)).Trim()
                    : "Choose a printer in the Photobooth Printer window on the laptop.", cors);
                return;
            }
            if (r.Method == "POST" && r.Path == "/print") { HandlePrint(s, r, cors); return; }
            SendJson(s, 404, false, "Not found.", cors);
        }

        void HandlePrint(Stream s, Request r, string cors)
        {
            int length;
            string job;
            if (!int.TryParse(r.Header("Content-Length"), out length) || length <= 0 || length > MaxBody)
            {
                SendJson(s, 413, false, "The photo is missing or too large.", cors);
                return;
            }
            if (!r.Query.TryGetValue("job", out job) || job.Length < 8 || job.Length > 100)
            {
                SendJson(s, 400, false, "The print request is incomplete.", cors);
                return;
            }
            var body = new byte[length];
            for (int got = 0; got < length;)
            {
                int n = s.Read(body, got, length - got);
                if (n == 0) return; // tablet went away mid-photo; it will retry
                got += n;
            }
            int copies = Math.Max(1, Math.Min(20, (int)r.Number("copies")));
            var result = printer.Print(job, body, copies, r.Number("w"), r.Number("h"));
            log(result.Ok
                ? "Sent " + copies + (copies == 1 ? " copy" : " copies") + " to the printer" + (result.Message.Length > 0 ? " - " + result.Message : "")
                : "Not printed: " + result.Message);
            SendJson(s, result.Ok ? 200 : 500, result.Ok, result.Message, cors);
        }

        string CheckCode(string given)
        {
            lock (guessGate)
            {
                if (DateTime.UtcNow < blockedUntil) return "Too many wrong codes. Wait a minute and try again.";
                if (given == config.Code) { wrongCodes = 0; return null; }
                if (++wrongCodes >= 10)
                {
                    wrongCodes = 0;
                    blockedUntil = DateTime.UtcNow.AddMinutes(1);
                }
                return "The code doesn't match the one shown on the laptop.";
            }
        }

        void SendAppFile(Stream s, string path)
        {
            if (path == "/app") { Send(s, 302, "text/plain", new byte[0], "Location: /app/\r\n"); return; }
            string relative = path.Substring(5);
            if (relative.Length == 0) relative = "index.html";
            string root = Path.GetFullPath(appDir) + Path.DirectorySeparatorChar;
            string file;
            try { file = Path.GetFullPath(Path.Combine(root, relative)); }
            catch (Exception) { file = ""; }
            if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(file))
            {
                Send(s, 404, "text/plain", Encoding.ASCII.GetBytes("Not found"), "");
                return;
            }
            string type;
            switch (Path.GetExtension(file).ToLowerInvariant())
            {
                case ".html": type = "text/html; charset=utf-8"; break;
                case ".js": type = "text/javascript; charset=utf-8"; break;
                case ".css": type = "text/css; charset=utf-8"; break;
                case ".svg": type = "image/svg+xml"; break;
                case ".png": type = "image/png"; break;
                case ".webmanifest": type = "application/manifest+json"; break;
                default: type = "application/octet-stream"; break;
            }
            Send(s, 200, type, File.ReadAllBytes(file), "");
        }

        static void SendJson(Stream s, int status, bool ok, string message, string headers)
        {
            var sb = new StringBuilder("{\"ok\":" + (ok ? "true" : "false") + ",\"message\":\"");
            foreach (char c in message)
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 32) sb.Append(' ');
                else sb.Append(c);
            }
            Send(s, status, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(sb.Append("\"}").ToString()), headers);
        }

        static void Send(Stream s, int status, string type, byte[] body, string headers)
        {
            var head = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + " " + (status < 400 ? "OK" : "Error") + "\r\nContent-Type: " +
                type + "\r\nContent-Length: " + body.Length + "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
                headers + "Connection: close\r\n\r\n");
            s.Write(head, 0, head.Length);
            s.Write(body, 0, body.Length);
            s.Flush();
        }

        /// <summary>A certificate made on this computer and kept, so the tablet's approval stays valid.</summary>
        static X509Certificate2 LoadCertificate(string dir)
        {
            string file = Path.Combine(dir, "certificate.pfx");
            if (File.Exists(file))
                try
                {
                    var saved = new X509Certificate2(file, "", X509KeyStorageFlags.UserKeySet);
                    if (saved.NotAfter > DateTime.Now.AddDays(7)) return saved;
                }
                catch (CryptographicException) { /* unreadable: make a new one */ }
            using (var key = RSA.Create())
            {
                key.KeySize = 2048;
                var request = new CertificateRequest("CN=Photobooth Printer", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                var names = new SubjectAlternativeNameBuilder();
                names.AddDnsName("localhost");
                names.AddIpAddress(IPAddress.Loopback);
                names.AddIpAddress(IPAddress.Parse("192.168.137.1"));
                foreach (var ip in Network.Addresses()) names.AddIpAddress(ip);
                request.CertificateExtensions.Add(names.Build());
                request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
                using (var made = request.CreateSelfSigned(DateTimeOffset.Now.AddDays(-1), DateTimeOffset.Now.AddDays(800)))
                    File.WriteAllBytes(file, made.Export(X509ContentType.Pfx, ""));
            }
            return new X509Certificate2(file, "", X509KeyStorageFlags.UserKeySet);
        }
    }

    static class Network
    {
        /// <summary>Addresses a tablet could use, the laptop's own hotspot first.</summary>
        public static List<IPAddress> Addresses()
        {
            return NetworkInterface.GetAllNetworkInterfaces()
                .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                .SelectMany(n => n.GetIPProperties().UnicastAddresses)
                .Select(a => a.Address)
                .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !a.ToString().StartsWith("169.254."))
                .OrderBy(a => a.ToString() == "192.168.137.1" ? 0 : 1)
                .ToList();
        }
    }

    class MainForm : Form
    {
        readonly Options options;
        readonly Config config;
        readonly PhotoPrinter printer;
        readonly Label address = new Label { AutoSize = true, Font = new Font("Segoe UI", 15, FontStyle.Bold) };
        readonly Label code = new Label { AutoSize = true, Font = new Font("Consolas", 24, FontStyle.Bold) };
        readonly ComboBox printers = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 330 };
        readonly ComboBox papers = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 330 };
        readonly ComboBox size = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 330 };
        readonly ListBox history = new ListBox { Width = 560, Height = 150, HorizontalScrollbar = true };

        public MainForm(Options options)
        {
            this.options = options;
            config = new Config(options.DataDir);
            printer = new PhotoPrinter(config, options);
            Text = "Photobooth Printer";
            Font = new Font("Segoe UI", 10);
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoSize = true;
            AutoSizeMode = AutoSizeMode.GrowAndShrink;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;

            var table = new TableLayoutPanel { AutoSize = true, ColumnCount = 2, Padding = new Padding(16) };
            Row(table, "Address", address);
            Row(table, "Code", code);
            Row(table, "Printer", printers);
            Row(table, "Paper", papers);
            Row(table, "Photo size", size);
            var buttons = new FlowLayoutPanel { AutoSize = true };
            buttons.Controls.Add(MakeButton("Print a test", TestPrint));
            buttons.Controls.Add(MakeButton("Printer options", OpenPreferences));
            buttons.Controls.Add(MakeButton("Allow the tablet through the firewall", AllowFirewall));
            buttons.Controls.Add(MakeButton("New code", delegate { config.NewCode(); code.Text = config.Code; }));
            buttons.MaximumSize = new Size(600, 0);
            table.Controls.Add(buttons);
            table.SetColumnSpan(buttons, 2);
            table.Controls.Add(history);
            table.SetColumnSpan(history, 2);
            Controls.Add(table);

            code.Text = config.Code;
            foreach (string name in PrinterSettings.InstalledPrinters) printers.Items.Add(name);
            string wanted = config.Printer.Length > 0 ? config.Printer : new PrinterSettings().PrinterName;
            if (printers.Items.Contains(wanted)) printers.SelectedItem = wanted;
            size.Items.Add("Fill the paper");
            size.Items.Add("Actual size of the design");
            size.SelectedIndex = config.ActualSize ? 1 : 0;
            LoadPrinter();
            printers.SelectedIndexChanged += delegate { LoadPrinter(); };
            papers.SelectedIndexChanged += delegate
            {
                config.Set("paper", (string)papers.SelectedItem);
                if (!PhotoPrinter.Supports4R(new PrinterSettings { PrinterName = config.Printer }, config.Paper))
                    MessageBox.Show(PhotoPrinter.No4R, Text);
            };
            size.SelectedIndexChanged += delegate { config.Set("size", size.SelectedIndex == 1 ? "actual" : "fit"); };

            ShowAddress();
            var timer = new System.Windows.Forms.Timer { Interval = 5000 };
            timer.Tick += delegate { ShowAddress(); };
            timer.Start();
            Load += delegate { StartServer(); WatchPrinter(); };
        }

        static void Row(TableLayoutPanel table, string name, Control control)
        {
            table.Controls.Add(new Label { Text = name, AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(3, 6, 12, 6) });
            control.Margin = new Padding(3, 6, 3, 6);
            table.Controls.Add(control);
        }

        static Button MakeButton(string text, EventHandler click)
        {
            var b = new Button { Text = text, AutoSize = true, Padding = new Padding(6, 3, 6, 3) };
            b.Click += click;
            return b;
        }

        void ShowAddress()
        {
            if (options.LocalOnly) { address.Text = "Test mode: this computer only"; return; }
            var all = Network.Addresses().Select(a => "https://" + a + ":" + options.Port).ToArray();
            address.Text = all.Length > 0 ? string.Join("\nor ", all) : "Not connected to a network";
        }

        void LoadPrinter()
        {
            var name = (string)printers.SelectedItem;
            if (name == null) return;
            config.Set("printer", name);
            papers.Items.Clear();
            var settings = new PrinterSettings { PrinterName = name };
            foreach (PaperSize p in settings.PaperSizes)
                if (!papers.Items.Contains(p.PaperName)) papers.Items.Add(p.PaperName);
            papers.Items.Add(PhotoPrinter.Custom4R);
            papers.SelectedItem = papers.Items.Contains(config.Paper)
                ? config.Paper : settings.DefaultPageSettings.PaperSize.PaperName;
            if (papers.SelectedItem != null) config.Set("paper", (string)papers.SelectedItem);
        }

        /// <summary>Printers report trouble some time after a photo was sent, so keep looking.</summary>
        void WatchPrinter()
        {
            var thread = new Thread(delegate()
            {
                for (string last = ""; ; Thread.Sleep(5000))
                {
                    if (config.Printer.Length == 0) continue;
                    string now = PhotoPrinter.PrinterWarning(config.Printer);
                    if (now != last) Log(now.Length > 0 ? "PROBLEM: " + now : "The printer is ready again.");
                    last = now;
                }
            });
            thread.IsBackground = true;
            thread.Start();
        }

        void StartServer()
        {
            try
            {
                new Server(options, config, printer, Log).Start();
                Log("Ready. Enter the address and code in the Photobooth app on the tablet.");
            }
            catch (SocketException)
            {
                MessageBox.Show("Photobooth Printer is already running, or another program is using its connection. Close it and try again.", Text);
                Close();
            }
        }

        void Log(string message)
        {
            if (!IsHandleCreated) return;
            BeginInvoke((Action)delegate
            {
                history.Items.Insert(0, DateTime.Now.ToString("HH:mm:ss") + "  " + message);
                if (history.Items.Count > 200) history.Items.RemoveAt(200);
            });
        }

        void TestPrint(object sender, EventArgs e)
        {
            byte[] data;
            using (var bmp = new Bitmap(1200, 1800))
            using (var g = Graphics.FromImage(bmp))
            using (var font = new Font("Segoe UI", 90, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var pen = new Pen(Color.Crimson, 24))
            using (var stream = new MemoryStream())
            {
                g.Clear(Color.White);
                g.DrawRectangle(pen, 12, 12, 1176, 1776);
                g.DrawString("TOP", font, Brushes.Black, 500, 80);
                g.DrawString("Photobooth\ntest print", font, Brushes.Black, 320, 760);
                Brush[] colours = { Brushes.Cyan, Brushes.Magenta, Brushes.Yellow, Brushes.Black, Brushes.Red, Brushes.Green, Brushes.Blue };
                for (int i = 0; i < colours.Length; i++) g.FillRectangle(colours[i], 150 + i * 130, 1300, 130, 200);
                bmp.Save(stream, ImageFormat.Png);
                data = stream.ToArray();
            }
            ThreadPool.QueueUserWorkItem(delegate
            {
                var r = printer.Print(Guid.NewGuid().ToString(), data, 1, 4, 6);
                Log(r.Ok ? "Test sent to the printer. " + r.Message : "Test failed: " + r.Message);
            });
        }

        void OpenPreferences(object sender, EventArgs e)
        {
            if (config.Printer.Length == 0) return;
            Process.Start("rundll32.exe", "printui.dll,PrintUIEntry /e /n \"" + config.Printer + "\"");
        }

        void AllowFirewall(object sender, EventArgs e)
        {
            // Only this program, only this port, only devices on the same local network.
            // Earlier rules for this program go first: Windows adds a blocking one if its own question was cancelled.
            string program = " program=\"" + Application.ExecutablePath + "\"";
            string rule = "/s /c \"netsh advfirewall firewall delete rule name=all dir=in" + program +
                " & netsh advfirewall firewall add rule name=\"Photobooth Printer\" dir=in action=allow protocol=TCP localport=" +
                options.Port + " remoteip=localsubnet" + program + "\"";
            try
            {
                using (var p = Process.Start(new ProcessStartInfo("cmd.exe", rule)
                    { Verb = "runas", UseShellExecute = true, WindowStyle = ProcessWindowStyle.Hidden }))
                {
                    p.WaitForExit(15000);
                    Log(p.HasExited && p.ExitCode == 0 ? "The firewall now lets the tablet in." : "The firewall could not be changed.");
                }
            }
            catch (System.ComponentModel.Win32Exception) { Log("Firewall change cancelled."); }
        }
    }
}
