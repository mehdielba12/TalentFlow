using System.Text;

namespace TalentFlow;

public sealed record PdfFile(byte[] Content, string Filename);

/// <summary>Reads one uploaded CV: PDF extension and signature, size limit, then antivirus.</summary>
public static class PdfUpload
{
    public const int MaxBytes = 5 * 1024 * 1024;

    public static async Task<PdfFile> Read(HttpRequest request, DocumentScanner scanner)
    {
        if (!request.HasFormContentType) throw new DomainError(400, "Envoyez un fichier PDF.");
        var file = (await request.ReadFormAsync()).Files.GetFile("file");
        if (file is null || file.Length == 0 || file.Length > MaxBytes || !Path.GetExtension(file.FileName).Equals(".pdf", StringComparison.OrdinalIgnoreCase))
            throw new DomainError(400, "CV PDF requis, 5 Mo maximum.");

        var content = new byte[file.Length];
        await using (var stream = file.OpenReadStream()) await stream.ReadExactlyAsync(content);
        if (!IsPdf(content)) throw new DomainError(400, "Le fichier n'est pas un PDF reconnu.");
        await scanner.Check(content);
        return new PdfFile(content, SafeName(file.FileName));
    }

    /// <summary>Starts with %PDF- and ends (within the last kilobyte) with %%EOF.</summary>
    public static bool IsPdf(byte[] content) =>
        content.Length >= 12
        && content.AsSpan(0, 5).SequenceEqual("%PDF-"u8)
        && Encoding.ASCII.GetString(content.AsSpan(Math.Max(0, content.Length - 1024))).Contains("%%EOF");

    /// <summary>Base name without path, control characters or quotes (used in Content-Disposition).</summary>
    public static string SafeName(string filename)
    {
        var name = Path.GetFileName(filename.Replace('\\', '/'));
        return new string(name.Where(c => !char.IsControl(c) && c != '"').Take(150).ToArray());
    }
}
