package me.hyunseob.droidpod;

/**
 * Shade-DS tokens for the native app, mirroring ui/src/theme.ts exactly
 * (itself verbatim from shifatmasud/Shade-DS Theme.tsx). The native
 * MainActivity and the /owner PodShell web UI read the same values, so
 * the phone screen and the web screen cannot drift apart again.
 * Pure Java (no android.*) so plain-JVM tests can pin the tokens.
 */
final class ShadeTheme {
    // Base units
    static final int SPACE = 4;
    static final int RADIUS = 4;

    // Space scale
    static final int SPACE_2XS = 2;
    static final int SPACE_XS = 4;
    static final int SPACE_S = 8;
    static final int SPACE_M = 12;
    static final int SPACE_L = 16;
    static final int SPACE_XL = 24;
    static final int SPACE_3XL = 40;
    static final int SPACE_5XL = 48;

    // Radius scale
    static final int RADIUS_S = 4;
    static final int RADIUS_M = 8;
    static final int RADIUS_L = 12;
    static final int RADIUS_XL = 16;
    static final int RADIUS_FULL = 9999;

    // Heights
    static final int HEIGHT_XS = 32;
    static final int HEIGHT_S = 40;
    static final int HEIGHT_M = 44;
    static final int HEIGHT_L = 56;

    // Type (Readable): Title M/S, Body L/M/S, Label L/M/S
    static final int TITLE_M = 16;
    static final int TITLE_S = 14;
    static final int BODY_L = 16;
    static final int BODY_M = 14;
    static final int BODY_S = 12;
    static final int LABEL_L = 14;
    static final int LABEL_M = 12;
    static final int LABEL_S = 11;

    // Opacity
    static final float OPACITY_SUBTLE = 0.1f;
    static final float OPACITY_DISABLED = 0.4f;

    final boolean dark;
    final int surface1;
    final int surface2;
    final int surface3;
    final int content1;
    final int content2;
    final int content3;
    final int accentSurface;
    final int accentContent;
    final int successSurface;
    final int successContent;
    final int warningSurface;
    final int warningContent;
    final int errorSurface;
    final int errorContent;
    final int focusSurface;
    final int focusContent;
    final int activeSurface;
    final int activeContent;

    private ShadeTheme(boolean dark) {
        this.dark = dark;
        if (dark) {
            surface1 = 0xFF0A0C0F; // pod icon dark bg
            surface2 = 0xFF1E1E1E;
            surface3 = 0xFF333333;
            content1 = 0xFFE0E0E0;
            content2 = 0xFFAAAAAA;
            content3 = 0xFF777777;
            accentSurface = 0xFFF0F0F0;
            accentContent = 0xFF0F0F0F;
            successSurface = 0xFF032A1D;
            successContent = 0xFF6DD78C;
            warningSurface = 0xFF2C1F04;
            warningContent = 0xFFFF9800;
            errorSurface = 0xFF281718;
            errorContent = 0xFFFF453A;
            focusSurface = 0xFF0D1B2A;
            focusContent = 0xFF64B5F6;
            activeSurface = 0xFF1C062E;
            activeContent = 0xFFD9A7F7;
        } else {
            surface1 = 0xFFFFFFFF;
            surface2 = 0xFFF5F5F5;
            surface3 = 0xFFEEEEEE;
            content1 = 0xFF111111;
            content2 = 0xFF555555;
            content3 = 0xFF888888;
            accentSurface = 0xFF0F0F0F;
            accentContent = 0xFFF0F0F0;
            successSurface = 0xFFE6F4EA;
            successContent = 0xFF1E8E3E;
            warningSurface = 0xFFFFF8E1;
            warningContent = 0xFFE67C00;
            errorSurface = 0xFFFBEAEB;
            errorContent = 0xFFC5221F;
            focusSurface = 0xFFE3F2FD;
            focusContent = 0xFF1565C0;
            activeSurface = 0xFFF3E5F5;
            activeContent = 0xFF6A1B9A;
        }
    }

    static ShadeTheme of(boolean dark) {
        return new ShadeTheme(dark);
    }

    /** Shade-DS getBorder1px diffused border: color at Opacity.Subtle. */
    int border() {
        return withAlpha(content1, OPACITY_SUBTLE);
    }

    /** Banner border: tone color diffused at 0.35, as PodShell draws it. */
    static int bannerBorder(int toneContent) {
        return withAlpha(toneContent, 0.35f);
    }

    static int withAlpha(int color, float opacity) {
        int alpha = Math.round(opacity * 255f);
        return (color & 0x00FFFFFF) | (alpha << 24);
    }
}
