package me.hyunseob.droidpod;

import android.app.KeyguardManager;
import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

/**
 * Lease-scoped wake discipline, independent of the optional visual
 * control indicator: while a screen lease is held, a display lock, a
 * CPU partial lock and a Wi-Fi low-latency lock keep the direct
 * connection warm; the moment the lease ends, is paused/revoked, or
 * the screen locks, every lock is released and the phone sleeps
 * normally. See {@link WakeHoldPolicy}.
 */
final class ControlScreenHold {
    private final PhoneAccessibilityService service;
    private PowerManager.WakeLock lock;
    private PowerManager.WakeLock cpuLock;
    private WifiManager.WifiLock wifiLock;
    private long generation;
    private boolean ownerHold;

    ControlScreenHold(PhoneAccessibilityService service) {
        this.service = service;
    }

    synchronized long generation() {
        return generation;
    }

    // Leave a previous successful input's timeout untouched until this input is sent.
    // True means this input alone started a provisional hold, to be dropped on failure.
    synchronized boolean begin(long ticket, long ttlMs) {
        return acquire(ticket, ttlMs, false);
    }

    synchronized void sent(long ticket, long ttlMs) {
        acquire(ticket, ttlMs, true);
    }

    /** Heartbeat from the session owner: renew locks without an input. */
    synchronized void heartbeat(long ttlMs) {
        acquire(generation, ttlMs, true);
    }

    synchronized void ownerSent(long ticket, long ttlMs) throws BridgeException {
        TakeControl.requireViewer(service);
        if (acquire(ticket, ttlMs, true)) ownerHold = true;
    }

    // A pause, revoke, screen-off or service stop invalidates an in-flight request even after resume.
    private boolean acquire(long ticket, long ttlMs, boolean renew) {
        if (ticket != generation) return false;
        try {
            if (ttlMs <= 0 || !allowed()) {
                cancel();
                return false;
            }
            if (!renew && lock != null && lock.isHeld()) return false;
            long holdMs = WakeHoldPolicy.holdMs(ttlMs, Prefs.isPaused(service),
                    service.isScreenOn(), false, Prefs.keepScreenOn(service));
            if (holdMs <= 0) {
                cancel();
                return false;
            }
            if (lock == null) {
                PowerManager power = service.getSystemService(PowerManager.class);
                // A service has no foreground Activity. No wake-up or on-after-release flags.
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock display = power.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK, "DroidPod:Control");
                display.setReferenceCounted(false);
                lock = display;
                PowerManager.WakeLock cpu = power.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK, "DroidPod:LeaseCpu");
                cpu.setReferenceCounted(false);
                cpuLock = cpu;
            }
            ownerHold = false;
            lock.acquire(holdMs);
            if (cpuLock != null) cpuLock.acquire(holdMs);
            acquireWifiLock(holdMs);
            return true;
        } catch (RuntimeException unavailable) {
            // A device that refuses screen locks must not change the outcome of an input.
            cancel();
            return false;
        }
    }

    private boolean allowed() {
        KeyguardManager keyguard = service.getSystemService(KeyguardManager.class);
        return service == PhoneAccessibilityService.instance && BridgeState.get().serviceRunning
                && Prefs.keepScreenOn(service) && !Prefs.isPaused(service)
                && service.isScreenOn() && keyguard != null
                && !keyguard.isKeyguardLocked() && !keyguard.isDeviceLocked();
    }

    /**
     * Best-effort: a refused Wi-Fi lock never changes an input outcome.
     * WifiLock has no timed acquire, so a generation-checked timer
     * releases it at the lease cap even if nothing else cancels first.
     * It needs only the WAKE_LOCK permission the app already holds.
     */
    private void acquireWifiLock(long holdMs) {
        try {
            if (wifiLock == null) {
                WifiManager wifi = (WifiManager) service.getApplicationContext()
                        .getSystemService(Context.WIFI_SERVICE);
                if (wifi == null) return;
                int mode = Build.VERSION.SDK_INT >= 29
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wifi.createWifiLock(mode, "DroidPod:LeaseWifi");
                wifiLock.setReferenceCounted(false);
            }
            wifiLock.acquire();
            final long gen = generation;
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                synchronized (ControlScreenHold.this) {
                    if (gen == generation && wifiLock != null) {
                        try {
                            if (wifiLock.isHeld()) wifiLock.release();
                        } catch (RuntimeException unavailable) {
                        } finally {
                            wifiLock = null;
                        }
                    }
                }
            }, holdMs);
        } catch (RuntimeException unavailable) {
            wifiLock = null;
        }
    }

    synchronized void checkWindow(String packageName) {
        if (lock == null && cpuLock == null && wifiLock == null) return;
        try {
            if (lock == null || !lock.isHeld() || !allowed()) {
                cancel();
            } else if (!ownerHold && ((Prefs.sensitiveGuardEnabled(service)
                    && Prefs.sensitiveApps(service).covers(packageName)) || service.sensitiveOnScreen() != null)) {
                cancel();
            }
        } catch (RuntimeException unavailable) {
            cancel();
        }
    }

    synchronized void cancel() {
        generation++;
        ownerHold = false;
        // Every lease lock goes together; each also has a hard timeout.
        try {
            if (lock != null && lock.isHeld()) lock.release();
        } catch (RuntimeException unavailable) {
        } finally {
            lock = null;
        }
        try {
            if (cpuLock != null && cpuLock.isHeld()) cpuLock.release();
        } catch (RuntimeException unavailable) {
        } finally {
            cpuLock = null;
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (RuntimeException unavailable) {
        } finally {
            wifiLock = null;
        }
    }
}
