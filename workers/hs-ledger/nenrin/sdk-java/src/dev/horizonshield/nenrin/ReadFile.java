package dev.horizonshield.nenrin;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CoderResult;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.CharBuffer;
import java.util.HashMap;
import java.util.Map;

/**
 * The one way the Java command reads a file it was given, as sdk/read_json_file.mjs and nenrin_verify/read_json_file.py:
 * the bytes must be one JSON text in UTF-8 with no byte order mark and no NUL byte. Anything else (a file that is not
 * there, is empty or was cut short, UTF-8 with a BOM, UTF-16 or UTF-32 with or without a BOM, bytes that are not UTF-8) is
 * refused before a single check runs, and nothing is converted.
 * The command prints the two lines of {@link Unreadable#lines} and exits {@link #UNREADABLE_EXIT} (4): 0 and 1 are the
 * verdicts, 2 is a usage error, 3 is furui's not_yet. The texts are the JavaScript and Python ones, byte for byte.
 * The fix lines name PowerShell commands; byte-boundary-windows.yml runs them on Windows PowerShell 5.1 and PowerShell 7.
 */
final class ReadFile {
    static final int UNREADABLE_EXIT = 4;
    private static final String IN_OUT = "where in.json is this file: [IO.File]::WriteAllText(\"$PWD\\out.json\", [IO.File]::ReadAllText(\"$PWD\\in.json\"%s))";
    private static final Map<String, String> FIX = new HashMap<>();
    static {
        FIX.put("utf8_bom", "save it as UTF-8 without a BOM (Windows PowerShell 5.1 adds one with -Encoding utf8). In PowerShell, " + String.format(IN_OUT, ""));
        FIX.put("utf16_bom", "save it as UTF-8 without a BOM (Windows PowerShell 5.1 writes UTF-16 with > and Out-File). In PowerShell, " + String.format(IN_OUT, ""));
        FIX.put("utf32_bom", "save it as UTF-8 without a BOM. In PowerShell, " + String.format(IN_OUT, ""));
        FIX.put("utf16le", "save it as UTF-8 without a BOM. In PowerShell, " + String.format(IN_OUT, ", [Text.Encoding]::Unicode"));
        FIX.put("utf16be", "save it as UTF-8 without a BOM. In PowerShell, " + String.format(IN_OUT, ", [Text.Encoding]::BigEndianUnicode"));
        FIX.put("not_utf8", "save it as UTF-8 without a BOM; it may be in a legacy code page (Windows PowerShell 5.1 Set-Content writes one). In Windows PowerShell 5.1, " + String.format(IN_OUT, ", [Text.Encoding]::Default"));
        FIX.put("nul", "save it as UTF-8 text; JSON never holds a NUL byte.");
        FIX.put("no_file", "check the path.");
        FIX.put("empty", "the program that was to write it may have stopped early; write it again.");
        FIX.put("not_json", "it may be cut short, or it may be another file than the one you meant; write it again as one JSON text.");
    }

    private ReadFile() {}

    static final class Unreadable extends IOException {
        private static final long serialVersionUID = 1L;
        final String path, kind, form;

        Unreadable(String path, String kind, String form) {
            super("could not read " + path + ": " + form + ". Nothing was checked.");
            this.path = path;
            this.kind = kind;
            this.form = form;
        }

        String fix() { return FIX.get(kind); }

        String lines(String prog) { return prog + ": " + getMessage() + "\n" + prog + ": fix: " + fix() + "\n"; }
    }

    private static boolean starts(byte[] b, int... xs) {
        if (b.length < xs.length) return false;
        for (int i = 0; i < xs.length; i++) if ((b[i] & 0xff) != xs[i]) return false;
        return true;
    }

    /** null when the bytes are readable, else {kind, form}. */
    static String[] sniff(byte[] b) {
        if (starts(b, 0xef, 0xbb, 0xbf)) return new String[] {"utf8_bom", "it is UTF-8 with a byte order mark (EF BB BF), not UTF-8 without one"};
        if (starts(b, 0xff, 0xfe, 0, 0)) return new String[] {"utf32_bom", "it is UTF-32LE with a byte order mark (FF FE 00 00), not UTF-8"};
        if (starts(b, 0, 0, 0xfe, 0xff)) return new String[] {"utf32_bom", "it is UTF-32BE with a byte order mark (00 00 FE FF), not UTF-8"};
        if (starts(b, 0xff, 0xfe)) return new String[] {"utf16_bom", "it is UTF-16LE with a byte order mark (FF FE), not UTF-8"};
        if (starts(b, 0xfe, 0xff)) return new String[] {"utf16_bom", "it is UTF-16BE with a byte order mark (FE FF), not UTF-8"};
        for (int z = 0; z < b.length; z++) {
            if (b[z] != 0) continue;
            if (b.length >= 2 && b[0] != 0 && b[1] == 0) return new String[] {"utf16le", "it looks like UTF-16LE without a byte order mark (a NUL after the first byte), not UTF-8"};
            if (b.length >= 2 && b[0] == 0 && b[1] != 0) return new String[] {"utf16be", "it looks like UTF-16BE without a byte order mark (a NUL before the first character), not UTF-8"};
            return new String[] {"nul", "it holds a NUL byte at offset " + z + ", which UTF-8 text never does"};
        }
        CharsetDecoder d = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT);
        ByteBuffer in = ByteBuffer.wrap(b);
        CharBuffer out = CharBuffer.allocate(Math.max(16, b.length));
        CoderResult r = d.decode(in, out, true);
        if (r.isError()) {
            int at = in.position();
            return new String[] {"not_utf8", String.format("it is not UTF-8: byte 0x%02X at offset %d does not start a UTF-8 sequence", b[at] & 0xff, at)};
        }
        return null;
    }

    /** null when readable bytes hold one JSON text, else {kind, form}. Only the syntax is looked at. */
    static String[] jsonForm(byte[] b) {
        if (b.length == 0) return new String[] {"empty", "it is empty"};
        try {
            Json.parse(b);
        } catch (Json.Bad e) {
            if (!"deep".equals(e.getMessage())) return new String[] {"not_json", "it is UTF-8 text but not JSON"};
        }
        return null;
    }

    /** What to say of a path that could not be opened, in the same words on every system. */
    private static String cannotOpen(String path) {
        if (Files.isDirectory(Paths.get(path))) return "it is a directory";
        return Files.exists(Paths.get(path)) ? "it could not be opened" : "there is no such file";
    }

    /** The bytes of path after the checks; {@link Unreadable} when they would be refused. */
    static byte[] readChecked(String path) throws IOException {
        byte[] b;
        try {
            b = Files.readAllBytes(Paths.get(path));
        } catch (IOException e) {
            throw new Unreadable(path, "no_file", cannotOpen(path));
        }
        String[] s = sniff(b);
        if (s == null) s = jsonForm(b);
        if (s != null) throw new Unreadable(path, s[0], s[1]);
        return b;
    }
}
