package me.hyunseob.droidpod;

import static org.junit.Assert.assertTrue;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.os.Looper;
import android.view.View;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.util.ReflectionHelpers;

/** The agent-control indicator must paint its glowing screen border, not only the cursor. */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class AgentOverlayTest {
    @Test
    @Config(sdk = 29)
    public void edgeGlowPaintsOnAndroid10Fallback() {
        TestApp.reset();
        A11y.reset();
        A11y a = new A11y();
        AgentOverlay overlay = new AgentOverlay(a.service);
        overlay.onActionStart("Muse", "click");
        org.robolectric.Shadows.shadowOf(Looper.getMainLooper()).idle();
        View view = ReflectionHelpers.getField(overlay, "view");
        ReflectionHelpers.setField(view, "presence", 1f);
        view.measure(View.MeasureSpec.makeMeasureSpec(720, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1600, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, 720, 1600);
        Bitmap bitmap = Bitmap.createBitmap(720, 1600, Bitmap.Config.ARGB_8888);
        view.draw(new Canvas(bitmap));
        int edge = bitmap.getPixel(360, 1);
        assertTrue("top edge should glow, pixel=" + Integer.toHexString(edge),
                Color.alpha(edge) > 20 && Color.blue(edge) > Color.red(edge));
        int centre = bitmap.getPixel(360, 800);
        assertTrue("centre stays clear, pixel=" + Integer.toHexString(centre),
                Color.alpha(centre) < 20);
        overlay.hideNow();
        org.robolectric.Shadows.shadowOf(Looper.getMainLooper()).idle();
        A11y.reset();
        TestApp.reset();
    }
}
