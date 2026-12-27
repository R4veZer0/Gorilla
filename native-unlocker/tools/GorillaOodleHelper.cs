using System;
using System.IO;
using System.Runtime.InteropServices;

namespace GorillaOodleHelper
{
    internal static class Program
    {
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr LoadLibraryW(string lpLibFileName);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Ansi)]
        private static extern IntPtr GetProcAddress(IntPtr hModule, string lpProcName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool FreeLibrary(IntPtr hModule);

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate long OodleLZDecompressDelegate(
            IntPtr input,
            long inputSize,
            IntPtr output,
            long outputSize,
            int fuzzSafe,
            int checkCrc,
            int verbosity,
            IntPtr decodeBuffer,
            long decodeBufferSize,
            IntPtr callback,
            IntPtr callbackUserData,
            IntPtr decoderMemory,
            long decoderMemorySize,
            int threadPhase
        );

        private static int Main(string[] args)
        {
            if (args.Length < 4)
            {
                Console.Error.WriteLine("Usage: GorillaOodleHelper.exe <oodleDllPath> <inputBinPath> <outputBinPath> <expandedSize>");
                return 1;
            }

            string oodlePath = args[0];
            string inputPath = args[1];
            string outputPath = args[2];
            int expandedSize;

            if (!int.TryParse(args[3], out expandedSize) || expandedSize <= 0)
            {
                Console.Error.WriteLine("Invalid expandedSize: " + args[3]);
                return 1;
            }

            if (!File.Exists(oodlePath))
            {
                Console.Error.WriteLine("oo2core_9_win64.dll not found at: " + oodlePath);
                return 2;
            }

            if (!File.Exists(inputPath))
            {
                Console.Error.WriteLine("Input file not found: " + inputPath);
                return 2;
            }

            IntPtr lib = LoadLibraryW(oodlePath);
            if (lib == IntPtr.Zero)
            {
                Console.Error.WriteLine("LoadLibraryW failed for oo2core_9_win64.dll (Win32 error " + Marshal.GetLastWin32Error() + ")");
                return 3;
            }

            try
            {
                IntPtr proc = GetProcAddress(lib, "OodleLZ_Decompress");
                if (proc == IntPtr.Zero)
                {
                    Console.Error.WriteLine("OodleLZ_Decompress export not found in " + oodlePath);
                    return 4;
                }

                OodleLZDecompressDelegate decompress =
                    (OodleLZDecompressDelegate)Marshal.GetDelegateForFunctionPointer(proc, typeof(OodleLZDecompressDelegate));

                byte[] input = File.ReadAllBytes(inputPath);
                byte[] output = new byte[expandedSize];

                GCHandle inHandle = GCHandle.Alloc(input, GCHandleType.Pinned);
                GCHandle outHandle = GCHandle.Alloc(output, GCHandleType.Pinned);
                try
                {
                    long result = decompress(
                        inHandle.AddrOfPinnedObject(),
                        input.Length,
                        outHandle.AddrOfPinnedObject(),
                        output.Length,
                        1,
                        0,
                        0,
                        IntPtr.Zero,
                        0,
                        IntPtr.Zero,
                        IntPtr.Zero,
                        IntPtr.Zero,
                        0,
                        3
                    );

                    if (result != expandedSize)
                    {
                        Console.Error.WriteLine("OodleLZ_Decompress returned " + result + " bytes, expected " + expandedSize);
                        return 5;
                    }
                }
                finally
                {
                    outHandle.Free();
                    inHandle.Free();
                }

                string outDir = Path.GetDirectoryName(outputPath);
                if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
                File.WriteAllBytes(outputPath, output);
                return 0;
            }
            finally
            {
                FreeLibrary(lib);
            }
        }
    }
}
