package me.hyunseob.droidpod;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import java.time.Duration;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.shadows.ShadowLooper;
import org.robolectric.shadows.ShadowToast;
import org.robolectric.util.ReflectionHelpers;

/** Synthetic key events and the local control stub only; no input is delivered to a device. */
@RunWith(RobolectricTestRunner.class)
public class HardwarePauseTest {
    private PhoneAccessibilityService service;

    @Before
    public void setUp() {
        TestApp.reset();
        TestApp.allow(true, true, true, true);
        TestApp.prefs().edit().putBoolean(Prefs.KEY_SETUP_COMPLETED, true).commit();
        service = PhoneAccessibilityService.instance;
    }

    private void press(long at) {
        assertFalse(service.onKeyEvent(new KeyEvent(at, at, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_DOWN, 0)));
        assertFalse(service.onKeyEvent(new KeyEvent(at, at + 30, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_VOLUME_DOWN, 0)));
    }

    @Test
    public void shortcutIsOptInAndCanOnlyPause() throws Exception {
        BridgeState.update(e -> {
            e.funnelReady = true;
            e.mcpUrl = "https://droidpod.example/mcp";
            e.clientCount = 0;
        });
        try (FakeTsfunnel server = new FakeTsfunnel().status("{\"paused\":false,\"client_count\":0}")
                .answer("/control/pause", 200, "{\"ok\":true}")) {
            assertFalse(Prefs.hardwarePauseEnabled(service));
            press(1000);
            press(1200);
            assertFalse(Prefs.isPaused(service));

            Prefs.setHardwarePause(service, true);
            assertTrue(Prefs.hardwarePauseEnabled(service));
            press(2000);
            assertFalse(Prefs.isPaused(service));
            press(2200);
            assertTrue(Prefs.isPaused(service));
            assertTrue(ShadowToast.getTextOfLatestToast().contains("Paused"));
            assertEquals("paused", new Bridge(new Transcript()).dispatch("click", "{}").optString("error_code"));
            TestApp.settle();

            press(3000);
            press(3200);
            TestApp.settle();
            assertTrue(Prefs.isPaused(service));
            Prefs.setHardwarePause(service, false);
            assertFalse(Prefs.hardwarePauseEnabled(service));
            assertTrue(Prefs.isPaused(service));
            BridgeService.setPaused(service, false);
            assertFalse(Prefs.isPaused(service));
        }
    }



    @Test
    public void unrelatedKeysAreIgnoredAndPassedThrough() {
        Prefs.setHardwarePause(service, true);
        for (long at : new long[] {1000, 1200}) {
            assertFalse(service.onKeyEvent(new KeyEvent(at, at, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_UP, 0)));
            assertFalse(service.onKeyEvent(new KeyEvent(at, at + 30, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_VOLUME_UP, 0)));
        }
        assertFalse(Prefs.isPaused(service));
    }

    @Test
    public void queuedInputDoesNotCrossAPauseOrStartWhilePaused() {
        Runnable verifyBlocked = () -> {
            assertTrue(InputPauseGuard.blocked(service));
            assertThrows(BridgeException.class, () -> InputPauseGuard.beforeInput(service));
        };
        Runnable before = InputPauseGuard.atArrival(service, verifyBlocked);
        InputPauseGuard.setPaused(service, true);
        Runnable during = InputPauseGuard.atArrival(service, verifyBlocked);
        InputPauseGuard.setPaused(service, false);
        before.run();
        during.run();
        assertFalse(InputPauseGuard.attached());
        assertFalse(InputPauseGuard.blocked(service));
    }

    @Test
    public void resumingDoesNotReviveAnInputThatStartedBeforePause() throws Exception {
        for (boolean attempted : new boolean[] {false, true}) {
            InputPauseGuard.begin(service);
            try {
                if (attempted) InputPauseGuard.beforeInput(service);
                InputPauseGuard.setPaused(service, true);
                InputPauseGuard.setPaused(service, false);
                BridgeException stopped = assertThrows(BridgeException.class, () -> InputPauseGuard.beforeInput(service));
                assertEquals("paused", stopped.code);
                assertEquals(attempted ? BridgeException.UNKNOWN : BridgeException.NOT_SENT, stopped.outcome);
            } finally {
                InputPauseGuard.end();
            }
        }
        InputPauseGuard.begin(service);
        try {
            InputPauseGuard.beforeInput(service);
        } finally {
            InputPauseGuard.end();
        }
    }

    @Test public void syncAfterQuickResumeStillReportsPauseEpoch() throws Exception {
        try (FakeTsfunnel server = new FakeTsfunnel().status("{\"paused\":false,\"pause_epoch\":0}")
                .answer("/control/pause", 200, "{\"ok\":true}")) {
            InputPauseGuard.setPaused(service, true);
            InputPauseGuard.setPaused(service, false);
            ControlClient.syncControl(service);
            String requests = server.takeRequests();
            assertTrue(requests, requests.contains("POST /control/pause"));
            assertTrue(requests, requests.contains("\"pause_epoch\":1"));
            assertTrue(requests, requests.contains("\"paused\":false"));
        }
    }
}
