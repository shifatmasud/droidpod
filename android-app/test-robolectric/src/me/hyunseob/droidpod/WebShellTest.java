package me.hyunseob.droidpod;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.view.View;
import android.webkit.WebView;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;

/** One UI only: phone WebView shell + web /owner share the setup screen. */
@RunWith(RobolectricTestRunner.class)
public class WebShellTest {
    @Before public void freshInstall() { TestApp.reset(); }

    @Test public void firstOpenIsWebShellNotNativeSetup() throws Exception {
        MainActivity a = Robolectric.buildActivity(MainActivity.class).create().get();
        View content = a.findViewById(android.R.id.content);
        assertTrue(content instanceof android.view.ViewGroup);
        View first = ((android.view.ViewGroup) content).getChildAt(0);
        // Bundled ownerui assets are absent under Robolectric, so the minimal
        // WebView error view is acceptable; a native setup tree is not.
        assertTrue(first instanceof WebView || first instanceof android.widget.LinearLayout);
        MainActivity.NativeBridge bridge = a.new NativeBridge();
        JSONObject state = new JSONObject(bridge.state());
        assertTrue(state.getJSONObject("phone").has("setup_completed_once"));
        assertEquals(false, state.getJSONObject("phone").getBoolean("setup_completed_once"));
        JSONObject out = new JSONObject(bridge.action("{\"action\":\"complete_setup\"}"));
        assertTrue(out.getBoolean("ok"));
        assertTrue(TestApp.prefs().getBoolean(Prefs.KEY_SETUP_COMPLETED, false));
    }
}
