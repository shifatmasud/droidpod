package me.hyunseob.droidpod;

/** Quoting helper for golden transcripts (native screen dump removed). */
final class ScreenDump {
    private ScreenDump() {}

    static String quote(CharSequence s) {
        return '"' + String.valueOf(s).replace("\\", "\\\\").replace("\n", "\\n").replace("\"", "\\\"") + '"';
    }
}
