package me.hyunseob.droidpod;

/** Pins native tokens to ui/src/theme.ts so native and /owner cannot drift. */
final class ShadeThemeTest {
    static void run() {
        ShadeTheme dark = ShadeTheme.of(true);
        Check.eq(0xFF0A0C0F, dark.surface1, "dark surface1");
        Check.eq(0xFF1E1E1E, dark.surface2, "dark surface2");
        Check.eq(0xFFE0E0E0, dark.content1, "dark content1");
        Check.eq(0xFF6DD78C, dark.successContent, "dark success");
        Check.eq(0xFFFF9800, dark.warningContent, "dark warning");
        Check.eq(0xFF64B5F6, dark.focusContent, "dark focus");
        ShadeTheme light = ShadeTheme.of(false);
        Check.eq(0xFFFFFFFF, light.surface1, "light surface1");
        Check.eq(0xFFF5F5F5, light.surface2, "light surface2");
        Check.eq(0xFF111111, light.content1, "light content1");
        Check.eq(0xFF137333, light.successContent, "light success");
        Check.eq(0xFF935200, light.warningContent, "light warning");
        Check.eq(16, ShadeTheme.SPACE_L, "space L");
        Check.eq(24, ShadeTheme.SPACE_XL, "space XL");
        Check.eq(16, ShadeTheme.RADIUS_XL, "radius XL");
        Check.eq(44, ShadeTheme.HEIGHT_M, "height M");
        Check.eq(56, ShadeTheme.HEIGHT_L, "height L");
        // Diffused border = content1 at Opacity.Subtle (0.1 -> alpha 26).
        Check.eq(26, dark.border() >>> 24, "border alpha");
    }
}
