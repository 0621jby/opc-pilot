using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class OpcFactoryJob
{
    private const uint Infinite = 0xffffffff;
    private const uint Failed = 0xffffffff;
    private const uint SuspendedNoWindow = 0x08000004;
    private const uint KillOnClose = 0x2000;

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimits Basic;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Accounting
    {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Startup
    {
        public int Size;
        public string Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XCount, YCount, Fill, Flags;
        public ushort ShowWindow, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    private static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits limits, int size);
    [DllImport("kernel32.dll")]
    private static extern bool QueryInformationJobObject(IntPtr job, int type, out Accounting info, int size, IntPtr returned);
    [DllImport("kernel32.dll")]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    private static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string exe, StringBuilder arguments, IntPtr processAttributes, IntPtr threadAttributes,
        bool inheritHandles, uint flags, IntPtr environment, string cwd, ref Startup startup, out ProcessInformation process);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int type);
    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll")]
    private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")]
    private static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")]
    private static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll")]
    private static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint ms);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    private static string Quote(string value)
    {
        var quoted = new StringBuilder("\"");
        var slashes = 0;
        foreach (char character in value)
        {
            if (character == '\\') { slashes++; continue; }
            quoted.Append('\\', character == '"' ? slashes * 2 + 1 : slashes);
            quoted.Append(character);
            slashes = 0;
        }
        return quoted.Append('\\', slashes * 2).Append('"').ToString();
    }

    private static bool Drain(IntPtr job)
    {
        TerminateJobObject(job, 125);
        for (int i = 0; i < 100; i++)
        {
            Accounting state;
            if (!QueryInformationJobObject(job, 1, out state, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero)) return false;
            if (state.ActiveProcesses == 0) return true;
            Thread.Sleep(30);
        }
        return false;
    }

    public static int Run(string exe, string[] args, string cwd, string stopFile, string resultFile, int ownerId, int timeoutMs)
    {
        IntPtr owner = OpenProcess(0x100000, false, ownerId);
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        var process = new ProcessInformation();
        string reason = "launch";
        uint childCode = 125;
        bool assigned = false;
        bool started = false;
        bool verified = false;
        try
        {
            if (owner == IntPtr.Zero || job == IntPtr.Zero || WaitForSingleObject(owner, 0) != 258 || File.Exists(stopFile))
            {
                reason = File.Exists(stopFile) ? "stopped" : "launch";
                verified = true;
                return 0;
            }
            var limits = new ExtendedLimits();
            limits.Basic.Flags = KillOnClose | 0x8;
            limits.Basic.ActiveLimit = 96;
            if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimits))))
            {
                verified = true;
                return 0;
            }
            var startup = new Startup();
            startup.Size = Marshal.SizeOf(typeof(Startup));
            startup.Flags = 0x100;
            startup.Input = GetStdHandle(-10);
            startup.Output = GetStdHandle(-11);
            startup.Error = GetStdHandle(-12);
            var line = new StringBuilder(Quote(exe));
            foreach (var argument in args) line.Append(' ').Append(Quote(argument));
            if (!CreateProcess(exe, line, IntPtr.Zero, IntPtr.Zero, true, SuspendedNoWindow, IntPtr.Zero, cwd, ref startup, out process))
            {
                verified = true;
                return 0;
            }
            assigned = AssignProcessToJobObject(job, process.Process);
            if (!assigned || ResumeThread(process.Thread) == Failed) return 0;
            started = true;
            var clock = Stopwatch.StartNew();
            var handles = new[] { process.Process, owner };
            while (true)
            {
                uint state = WaitForMultipleObjects(2, handles, false, 75);
                if (state == 0)
                {
                    if (GetExitCodeProcess(process.Process, out childCode)) reason = "exit";
                    break;
                }
                if (state == 1 || File.Exists(stopFile)) { reason = "stopped"; break; }
                if (state == Failed) break;
                if (clock.ElapsedMilliseconds >= timeoutMs) { reason = "timeout"; break; }
            }
            return 0;
        }
        finally
        {
            if (assigned) verified = Drain(job);
            else if (process.Process != IntPtr.Zero)
            {
                TerminateProcess(process.Process, 125);
                verified = WaitForSingleObject(process.Process, 3000) == 0;
            }
            if (job != IntPtr.Zero) CloseHandle(job);
            if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
            if (process.Process != IntPtr.Zero) CloseHandle(process.Process);
            if (owner != IntPtr.Zero) CloseHandle(owner);
            File.WriteAllText(resultFile, "{\"verified\":" + (verified ? "true" : "false") + ",\"started\":" + (started ? "true" : "false") + ",\"reason\":\"" + reason + "\",\"code\":" + childCode + "}");
        }
    }
}
