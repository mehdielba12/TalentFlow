using System.Buffers.Binary;
using System.Net.Sockets;
using System.Text;

namespace TalentFlow;

/// <summary>
/// Streams a file to ClamAV (clamd INSTREAM protocol). Fails closed: if the scanner is
/// unreachable or answers anything but OK, the file is refused.
/// </summary>
public sealed class DocumentScanner(IConfiguration config)
{
    const int ChunkSize = 65536;
    static readonly SemaphoreSlim Slots = new(4);

    public async Task Check(byte[] data)
    {
        if (!await Slots.WaitAsync(0)) throw new DomainError(429, "Le service d’analyse est occupé. Réessayez dans un instant.");
        try { await Scan(data); }
        finally { Slots.Release(); }
    }

    async Task Scan(byte[] data)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        using var client = new TcpClient();
        string result;
        try
        {
            await client.ConnectAsync(config["Scanner:Host"] ?? "clamav", 3310, timeout.Token);
            await using var stream = client.GetStream();
            await stream.WriteAsync(Encoding.ASCII.GetBytes("zINSTREAM\0"), timeout.Token);
            var size = new byte[4];
            for (var offset = 0; offset < data.Length; offset += ChunkSize)
            {
                var length = Math.Min(ChunkSize, data.Length - offset);
                BinaryPrimitives.WriteInt32BigEndian(size, length);
                await stream.WriteAsync(size, timeout.Token);
                await stream.WriteAsync(data.AsMemory(offset, length), timeout.Token);
            }
            await stream.WriteAsync(new byte[4], timeout.Token); // zero-length chunk ends the stream

            var response = new byte[2048];
            var count = 0;
            while (count < response.Length)
            {
                var read = await stream.ReadAsync(response.AsMemory(count), timeout.Token);
                if (read == 0) break;
                count += read;
                if (Array.IndexOf(response, (byte)0, 0, count) >= 0) break; // replies are NUL-terminated
            }
            result = Encoding.UTF8.GetString(response, 0, count);
        }
        catch (Exception e) when (e is SocketException or IOException or OperationCanceledException)
        {
            throw new DomainError(503, "Analyse antivirus indisponible. Aucun fichier n'a été enregistré.");
        }
        if (result.Contains("FOUND")) throw new DomainError(400, "Fichier refusé : contenu dangereux détecté.");
        if (!result.Contains("OK")) throw new DomainError(503, "Analyse antivirus indisponible. Réessayez.");
    }
}
