using System.IO.Compression;
using System.IO.Hashing;
using System.Xml;
using System.Xml.Linq;

namespace DmrImport;

internal sealed class ArchiveIntegrityException(string message, Exception? inner = null) : IOException(message, inner);

internal static class ArchiveReader
{
    internal static IEnumerable<T> Read<T>(Stream file, string fileName, int sampleLimit,
        Func<long, XElement, T> project, CancellationToken ct, Func<long, bool>? include = null)
    {
        if (fileName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase))
        {
            foreach (var vehicle in ReadVehicles(file, sampleLimit, project, ct, include))
                yield return vehicle;
            yield break;
        }

        using var zip = OpenZipPart(() => new ZipArchive(file, ZipArchiveMode.Read, leaveOpen: true));
        var entry = OpenZipPart(() => zip.Entries.SingleOrDefault(e =>
            string.Equals(e.Name, "ESStatistikListeModtag.xml", StringComparison.OrdinalIgnoreCase)))
            ?? throw new InvalidDataException("ZIP-filen mangler ESStatistikListeModtag.xml.");

        using var data = OpenZipPart(entry.Open);
        using var verified = new CheckedStream(data);
        using var records = ReadVehicles(verified, sampleLimit, project, ct, include).GetEnumerator();
        while (true)
        {
            bool more;
            try
            {
                more = records.MoveNext();
            }
            catch (XmlException) when (sampleLimit == 0)
            {
                // A flipped byte can break XML before the reader reaches the end.
                // Distinguish a bad download from valid ZIP data with invalid XML.
                verified.CopyTo(Stream.Null);
                verified.Check(entry);
                throw;
            }
            if (!more) break;
            yield return records.Current;
        }

        if (sampleLimit == 0)
            verified.Check(entry);
    }

    private static T OpenZipPart<T>(Func<T> open)
    {
        try { return open(); }
        catch (Exception error) when (error is InvalidDataException or EndOfStreamException)
        {
            throw new ArchiveIntegrityException("ZIP-filens struktur er beskadiget.", error);
        }
    }

    private static IEnumerable<T> ReadVehicles<T>(Stream input, int sampleLimit,
        Func<long, XElement, T> project, CancellationToken ct, Func<long, bool>? include)
    {
        using var xml = XmlReader.Create(input, new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null
        });
        var ns = DmrVehicle.Dmr.NamespaceName;
        xml.MoveToContent();
        xml.ReadStartElement("ESStatistikListeModtag_I", ns);
        xml.MoveToContent();
        xml.ReadStartElement("StatistikSamling", ns);

        long ordinal = 0;
        while (xml.MoveToContent() == XmlNodeType.Element)
        {
            ct.ThrowIfCancellationRequested();
            if (!xml.IsStartElement("Statistik", ns))
                throw new InvalidDataException("Uventet element i StatistikSamling.");
            ordinal++;
            if (include is null || include(ordinal))
                yield return project(ordinal, (XElement)XNode.ReadFrom(xml));
            else
                xml.Skip();
            if (sampleLimit > 0 && ordinal == sampleLimit)
                yield break;
        }

        xml.ReadEndElement();
        xml.MoveToContent();
        xml.ReadEndElement();
        if (xml.MoveToContent() != XmlNodeType.None)
            throw new InvalidDataException("Uventede data efter XML-rodens slutning.");
    }

    private sealed class CheckedStream(Stream source) : Stream
    {
        private readonly Crc32 _crc = new();
        private long BytesRead { get; set; }

        internal void Check(ZipArchiveEntry entry)
        {
            if (BytesRead != entry.Length || _crc.GetCurrentHashAsUInt32() != entry.Crc32)
                throw new ArchiveIntegrityException("XML-postens længde eller CRC32 stemmer ikke med ZIP-kataloget.");
        }

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            int count;
            try { count = source.Read(buffer); }
            catch (Exception error) when (error is InvalidDataException or EndOfStreamException)
            {
                throw new ArchiveIntegrityException("ZIP-filens komprimerede data er beskadiget.", error);
            }
            _crc.Append(buffer[..count]);
            BytesRead += count;
            return count;
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => BytesRead; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
