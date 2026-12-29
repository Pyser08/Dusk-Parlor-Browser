package app.dusk.parlor;

import android.content.Context;
import android.graphics.*;
import android.hardware.Camera;
import android.view.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.*;

/** 카메라로 QR을 읽는 화면. 찍은 것은 어디에도 남기지 않는다. */
@SuppressWarnings("deprecation")
final class Scan extends TextureView implements TextureView.SurfaceTextureListener, Camera.PreviewCallback {
  interface Found { boolean take(String text); }
  private final Found found; private final Runnable fail;
  private Camera cam; private int pw, ph, turn; private volatile boolean busy, done;
  private final Paint shade = new Paint();

  Scan(Context c, Found found, Runnable fail) { super(c); this.found = found; this.fail = fail; setSurfaceTextureListener(this); }

  @Override public void onSurfaceTextureAvailable(SurfaceTexture t, int w, int h) {
    try {
      Camera.CameraInfo i = new Camera.CameraInfo(); int id = 0;
      for (int n = 0; n < Camera.getNumberOfCameras(); n++) { Camera.getCameraInfo(n, i); if (i.facing == Camera.CameraInfo.CAMERA_FACING_BACK) { id = n; break; } }
      cam = Camera.open(id);
      Camera.getCameraInfo(id, i);
      int deg = ((WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay().getRotation() * 90;
      turn = i.facing == Camera.CameraInfo.CAMERA_FACING_FRONT ? (360 - (i.orientation + deg) % 360) % 360 : (i.orientation - deg + 360) % 360;
      cam.setDisplayOrientation(turn);
      Camera.Parameters p = cam.getParameters();
      Camera.Size best = null;
      for (Camera.Size s : p.getSupportedPreviewSizes()) if (s.width <= 1920 && (best == null || Math.abs(s.width - 1280) < Math.abs(best.width - 1280))) best = s;
      if (best != null) p.setPreviewSize(best.width, best.height);
      List<String> f = p.getSupportedFocusModes();
      if (f != null && f.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
      cam.setParameters(p);
      Camera.Size s = cam.getParameters().getPreviewSize(); pw = s.width; ph = s.height;
      cam.setPreviewTexture(t);
      cam.setPreviewCallback(this);
      cam.startPreview();
      fit(w, h);
    } catch (Exception e) { stop(); post(fail); }
  }
  /** 화면을 꽉 채우되 찌그러지지 않게 */
  private void fit(int w, int h) {
    if (pw == 0) return;
    boolean side = turn % 180 != 0; float iw = side ? ph : pw, ih = side ? pw : ph;
    float k = Math.max(w / iw, h / ih);
    Matrix m = new Matrix(); m.setScale(iw * k / w, ih * k / h, w / 2f, h / 2f); setTransform(m);
  }
  @Override public void onPreviewFrame(byte[] d, Camera c) {
    if (busy || done) return;
    busy = true;
    byte[] copy = d.clone();
    Net.POOL.execute(() -> {
      String t = null;
      LuminanceSource l = new PlanarYUVLuminanceSource(copy, pw, ph, 0, 0, pw, ph, false);
      for (LuminanceSource x : new LuminanceSource[] {l, l.invert()}) try { t = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(x)), Collections.singletonMap(DecodeHintType.TRY_HARDER, true)).getText(); break; } catch (Exception ignored) {}
      String got = t;
      if (got != null) post(() -> { if (!done && found.take(got)) { done = true; performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); } });
      busy = false;
    });
  }
  void stop() { done = true; if (cam != null) { try { cam.setPreviewCallback(null); cam.stopPreview(); cam.release(); } catch (Exception ignored) {} cam = null; } }
  @Override public void onSurfaceTextureSizeChanged(SurfaceTexture t, int w, int h) { fit(w, h); }
  @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture t) { stop(); return true; }
  @Override public void onSurfaceTextureUpdated(SurfaceTexture t) {}
}
