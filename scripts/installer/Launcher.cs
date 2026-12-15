using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Launcher
{
    const string Web = "http://127.0.0.1:18418";
    const string Api = "http://127.0.0.1:18419";
    static readonly string App = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Data = Path.GetFullPath(Environment.GetEnvironmentVariable("DESIGNSTUDIO_DATA_DIR") ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DesignStudio", "Data"));
    static readonly string Tag = @"Local\DesignStudio-" + BuildKey(Data);
    static readonly string Logs = Path.Combine(Data, "logs");

    [STAThread]
    public static int Main(string[] args)
    {
        bool check = args.Contains("--check");
        bool models = args.Contains("--models");
        bool smoke = args.Contains("--smoke-serve") && Environment.GetEnvironmentVariable("DESIGNSTUDIO_INSTALL_TEST") == "1";
        if (args.Contains("--stop")) return StopExisting();
        Directory.CreateDirectory(Logs);

        using (var single = new Mutex(false, Tag))
        {
            bool owned = false;
            try { owned = single.WaitOne(0); }
            catch (AbandonedMutexException) { owned = true; }
            if (!owned)
            {
                if (check) return 2;
                try { using (var open = EventWaitHandle.OpenExisting(Tag + (models ? "-models" : "-open"))) open.Set(); }
                catch (WaitHandleCannotBeOpenedException) { }
                return 0;
            }
            try
            {
                if (IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()
                    .Any(x => x.Port == 18418 || x.Port == 18419))
                    throw new InvalidOperationException("Local port 18418 or 18419 is in use. No other program was stopped.");

                using (var stop = new EventWaitHandle(false, EventResetMode.ManualReset, Tag + "-stop"))
                using (var open = new EventWaitHandle(false, EventResetMode.AutoReset, Tag + "-open"))
                using (var openModels = new EventWaitHandle(false, EventResetMode.AutoReset, Tag + "-models"))
                using (var job = new ChildJob())
                using (var api = StartApi(job))
                using (var web = StartWeb(job))
                {
                    WaitReady(api, Api + "/health", "\"status\":\"ok\"", stop);
                    WaitReady(web, Web + "/editor/new", "DesignStudio", stop);
                    WaitReady(api, Api + "/ai/pipelines", "bg-remove", stop);
                    WaitReady(api, Api + "/desktop/models", "yunet-face", stop);
                    File.WriteAllText(Path.Combine(Logs, "startup.txt"), "Ready: " + Web + "/editor/new" + Environment.NewLine);
                    if (check) return 0;
                    if (smoke)
                    {
                        while (!stop.WaitOne(250) && !api.HasExited && !web.HasExited) {}
                        return stop.WaitOne(0) ? 0 : 1;
                    }
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    using (var tray = new NotifyIcon())
                    using (var menu = new ContextMenuStrip())
                    using (var tick = new System.Windows.Forms.Timer())
                    {
                        tray.Icon = SystemIcons.Application;
                        tray.Text = "DesignStudio";
                        menu.Items.Add("Open DesignStudio", null, delegate { OpenSafely(tray); });
                        menu.Items.Add("Download AI models...", null, delegate { OpenModels(tray); });
                        menu.Items.Add(new ToolStripSeparator());
                        menu.Items.Add("Exit DesignStudio", null, delegate { Application.ExitThread(); });
                        tray.ContextMenuStrip = menu;
                        tray.DoubleClick += delegate { OpenSafely(tray); };
                        tray.Visible = true;
                        tick.Interval = 500;
                        tick.Tick += delegate
                        {
                            if (stop.WaitOne(0)) { Application.ExitThread(); return; }
                            if (open.WaitOne(0)) OpenSafely(tray);
                            if (openModels.WaitOne(0)) OpenModels(tray);
                            if (api.HasExited || web.HasExited)
                            {
                                MessageBox.Show("A local service stopped. Logs: " + Logs, "DesignStudio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                                Application.ExitThread();
                            }
                        };
                        tick.Start();
                        if (models) OpenModels(tray);
                        else OpenSafely(tray);
                        Application.Run();
                        tray.Visible = false;
                    }
                    return 0;
                }
            }
            catch (Exception e)
            {
                File.WriteAllText(Path.Combine(Logs, "startup.txt"), "Failed: " + e.Message + Environment.NewLine);
                if (!check && !(e is OperationCanceledException))
                    MessageBox.Show(e.Message + "\r\n\r\nLogs: " + Logs, "DesignStudio could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            finally { single.ReleaseMutex(); }
        }
    }

    static int StopExisting()
    {
        try
        {
            using (var stop = EventWaitHandle.OpenExisting(Tag + "-stop")) stop.Set();
            using (var mutex = Mutex.OpenExisting(Tag))
            {
                try
                {
                    if (!mutex.WaitOne(TimeSpan.FromSeconds(25))) return 1;
                    mutex.ReleaseMutex();
                }
                catch (AbandonedMutexException) { mutex.ReleaseMutex(); }
            }
        }
        catch (WaitHandleCannotBeOpenedException) {}
        return 0;
    }

    static string BuildKey(string path)
    {
        using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(path.ToUpperInvariant()))).Replace("-", "").Substring(0, 24);
    }

    static Process StartApi(ChildJob job)
    {
        var settings = StartInfo(Path.Combine(App, "python", "python.exe"), "-B -s desktop_api.py", Path.Combine(App, "api"));
        settings.EnvironmentVariables["AI_JOB_BACKEND"] = "inline";
        settings.EnvironmentVariables["AI_ALLOW_MOCK"] = "false";
        settings.EnvironmentVariables["CORS_ORIGINS"] = "[\"" + Web + "\"]";
        settings.EnvironmentVariables["CORS_ORIGIN_REGEX"] = "^$";
        settings.EnvironmentVariables["DS_MODEL_REGISTRY"] = Path.Combine(App, "ai", "models.registry.json");
        settings.EnvironmentVariables["DS_MODELS_DIR"] = Path.Combine(Data, "models");
        settings.EnvironmentVariables["DS_AI_JOBS_DIR"] = Path.Combine(Data, "jobs");
        settings.EnvironmentVariables["PYTHONNOUSERSITE"] = "1";
        settings.EnvironmentVariables.Remove("PYTHONPATH");
        settings.EnvironmentVariables.Remove("PYTHONHOME");
        return StartLogged(settings, job, "api");
    }

    static Process StartWeb(ChildJob job)
    {
        var settings = StartInfo(Path.Combine(App, "node", "node.exe"), "node_modules\\next\\dist\\bin\\next start -H 127.0.0.1 -p 18418", Path.Combine(App, "web"));
        settings.EnvironmentVariables["NODE_ENV"] = "production";
        settings.EnvironmentVariables["NEXT_DIST_DIR"] = ".next-release";
        settings.EnvironmentVariables["NEXT_TELEMETRY_DISABLED"] = "1";
        settings.EnvironmentVariables["HOSTNAME"] = "127.0.0.1";
        settings.EnvironmentVariables["PORT"] = "18418";
        settings.EnvironmentVariables.Remove("NODE_PATH");
        settings.EnvironmentVariables.Remove("NODE_OPTIONS");
        return StartLogged(settings, job, "web");
    }

    static ProcessStartInfo StartInfo(string file, string args, string working)
    {
        return new ProcessStartInfo(file, args) {
            WorkingDirectory = working, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardError = true, RedirectStandardOutput = true
        };
    }

    static Process StartLogged(ProcessStartInfo settings, ChildJob job, string name)
    {
        var process = new Process { StartInfo = settings };
        var stdout = Path.Combine(Logs, name + ".out.log");
        var stderr = Path.Combine(Logs, name + ".err.log");
        File.WriteAllText(stdout, "");
        File.WriteAllText(stderr, "");
        process.OutputDataReceived += delegate(object s, DataReceivedEventArgs line) { Append(stdout, line.Data); };
        process.ErrorDataReceived += delegate(object s, DataReceivedEventArgs line) { Append(stderr, line.Data); };
        try
        {
            if (!process.Start()) throw new InvalidOperationException("Could not start " + name);
            job.Add(process);
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            return process;
        }
        catch
        {
            try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) {}
            process.Dispose();
            throw;
        }
    }

    static void Append(string file, string message)
    {
        if (message == null) return;
        try { File.AppendAllText(file, message + Environment.NewLine); }
        catch (IOException) {}
    }

    static void WaitReady(Process process, string url, string expected, EventWaitHandle stop)
    {
        var timeout = Stopwatch.StartNew();
        do
        {
            if (stop.WaitOne(0)) throw new OperationCanceledException();
            if (process.HasExited) throw new InvalidOperationException("Service exited (" + process.ExitCode + "): " + url);
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(url);
                request.Proxy = null;
                request.Timeout = 3000;
                request.ReadWriteTimeout = 3000;
                using (var reply = request.GetResponse())
                using (var reader = new StreamReader(reply.GetResponseStream()))
                    if (reader.ReadToEnd().Contains(expected)) return;
            }
            catch (WebException e) { if (e.Response != null) e.Response.Dispose(); }
            if (stop.WaitOne(300)) throw new OperationCanceledException();
        } while (timeout.Elapsed < TimeSpan.FromSeconds(35));
        throw new TimeoutException("The local service did not become ready: " + url);
    }

    static void OpenSafely(NotifyIcon tray, string route = "/editor/new")
    {
        string url = Web + route;
        try
        {
            string edge = new[] {
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
            }.Distinct().Select(p => Path.Combine(p, "Microsoft", "Edge", "Application", "msedge.exe"))
                .FirstOrDefault(File.Exists);
            if (edge == null) Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            else
            {
                string profile = Path.Combine(Data, "browser");
                Process.Start(new ProcessStartInfo(edge, "--no-first-run --no-default-browser-check --app=" + url + " --user-data-dir=\"" + profile + "\"") { UseShellExecute = true });
            }
        }
        catch (Exception e) { tray.ShowBalloonTip(5000, "Open your browser manually", url + "\n" + e.Message, ToolTipIcon.Warning); }
    }

    static void OpenModels(NotifyIcon tray)
    {
        OpenSafely(tray, "/settings/ai-models");
    }

    sealed class ChildJob : IDisposable
    {
        IntPtr handle;

        [StructLayout(LayoutKind.Sequential)]
        struct BasicLimits
        {
            public long processTime, jobTime;
            public uint flags;
            public UIntPtr minWorking, maxWorking;
            public uint active;
            public UIntPtr affinity;
            public uint priority, scheduling;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct IoCounters { public ulong a, b, c, d, e, f; }
        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimits
        {
            public BasicLimits basic;
            public IoCounters io;
            public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
        }
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr h, int info, IntPtr data, uint length);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr h, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

        public ChildJob()
        {
            handle = CreateJobObject(IntPtr.Zero, null);
            if (handle == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
            var data = new ExtendedLimits();
            data.basic.flags = 0x2000; // KILL_ON_JOB_CLOSE
            int size = Marshal.SizeOf(data);
            IntPtr buffer = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(data, buffer, false);
                if (!SetInformationJobObject(handle, 9, buffer, (uint)size))
                {
                    int error = Marshal.GetLastWin32Error();
                    Dispose();
                    throw new System.ComponentModel.Win32Exception(error);
                }
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        public void Add(Process p)
        {
            if (!AssignProcessToJobObject(handle, p.Handle)) throw new System.ComponentModel.Win32Exception();
        }
        public void Dispose()
        {
            if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; }
        }
    }
}

