package app.dusk.parlor;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.content.ClipboardManager;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.net.*;
import android.os.*;
import android.provider.MediaStore;
import android.text.*;
import android.view.*;
import android.view.inputmethod.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;
import org.json.*;

/** 화면은 넷: 서버 목록, QR 비추기, 코드 넣기, 리스(웹 화면). 마지막에 쓰던 서버로 바로 들어간다. */
@SuppressLint({"SetTextI18n", "SetJavaScriptEnabled"})
public final class Main extends Activity {
  static final int BG = 0xff21222d, UP = 0xff34363f, FG = 0xfff8f8f2, SOFT = 0xffb0b6c8, KEY = 0xffb9a8ff, ON = 0xff1d1640, RED = 0xffff9d94;
  private static final int ASK_CAM = 1, PICK = 2, ASK_SAVE = 3;

  private FrameLayout root; private SharedPreferences box; private WebView web; private Scan scan; private Net.Tunnel tunnel;
  private JSONObject now; private String origin = ""; private int turn; private String page = ""; private long left; private boolean front;
  private ValueCallback<Uri[]> picking; private String[] saveLater; private ConnectivityManager.NetworkCallback watch; private Network last;

  // ── 살아 있는 동안 ──
  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    box = getSharedPreferences("parlor", MODE_PRIVATE);
    names(box);
    if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
    root = new FrameLayout(this); root.setBackgroundColor(BG); setContentView(root);
    ConnectivityManager cm = getSystemService(ConnectivityManager.class);
    watch = new ConnectivityManager.NetworkCallback() {
      @Override public void onAvailable(Network n) { runOnUiThread(() -> { boolean changed = last != null && !last.equals(n); last = n; if (page.equals("fail") && now != null) open(now); else if (changed && tunnel != null) { if (front) tunnel.wake(); else tunnel.reset(); } }); }
    };
    cm.registerDefaultNetworkCallback(watch);
    JSONObject s = byId(box.getString("last", ""));
    if (s != null) open(s); else home();
  }
  /** 도메인마다 마지막으로 통한 주소를 꺼내고, 바뀌면 적어 둔다(Net.reach가 쓴다) */
  private static void names(android.content.SharedPreferences box) {
    try { JSONObject o = new JSONObject(box.getString("names", "{}")); for (java.util.Iterator<String> i = o.keys(); i.hasNext(); ) { String h = i.next(), a = o.getString(h); if (a.matches("[\\d.]+|[\\da-fA-F:.]*:[\\da-fA-F:.]*")) Net.KNOWN.putIfAbsent(h, java.net.InetAddress.getByName(a)); } } catch (JSONException | java.io.IOException ignored) {}
    Net.learned = () -> { JSONObject o = new JSONObject(); try { for (Map.Entry<String, java.net.InetAddress> e : Net.KNOWN.entrySet()) o.put(e.getKey(), e.getValue().getHostAddress()); } catch (JSONException ignored) {} box.edit().putString("names", o.toString()).apply(); };
  }
  /** 이만큼 뒤에 있었으면 연결이 죽었다고 본다. 안드로이드 15부터는 앱이 뒤로 가면 5초 뒤에 인터넷을 끊는다 */
  private static final long ASLEEP = Build.VERSION.SDK_INT >= 35 ? 4500 : 60000;
  @Override protected void onStop() { super.onStop(); front = false; left = SystemClock.elapsedRealtime(); if (scan != null) home(); }
  @Override protected void onStart() { super.onStart(); front = true; if (page.equals("fail") && now != null) open(now); else if (left > 0 && SystemClock.elapsedRealtime() - left > ASLEEP && tunnel != null) tunnel.wake(); }
  @Override protected void onDestroy() {
    getSystemService(ConnectivityManager.class).unregisterNetworkCallback(watch);
    leave(); super.onDestroy();
  }
  @Override public void onBackPressed() {
    if (page.equals("web")) web.evaluateJavascript("!!(window.Parlor&&Parlor.back&&Parlor.back())", v -> { if (!"true".equals(v)) moveTaskToBack(true); });
    else if (page.equals("home")) moveTaskToBack(true);
    else home();
  }

  // ── 저장된 서버 ──
  private JSONArray servers() { try { return new JSONArray(box.getString("servers", "[]")); } catch (JSONException e) { return new JSONArray(); } }
  private JSONObject byId(String id) { JSONArray a = servers(); for (int i = 0; i < a.length(); i++) if (a.optJSONObject(i).optString("id").equals(id)) return a.optJSONObject(i); return null; }
  private void keep(JSONObject s) {
    JSONArray a = servers(), out = new JSONArray(); int port = 17810;
    for (int i = 0; i < a.length(); i++) { JSONObject o = a.optJSONObject(i); if (o.optString("id").equals(s.optString("id"))) { if (!s.has("local")) put(s, "local", o.optInt("local")); } else { out.put(o); port = Math.max(port, o.optInt("local")); } }
    if (!s.has("local")) put(s, "local", port + 1);
    out.put(s);
    box.edit().putString("servers", out.toString()).putString("last", s.optString("id")).apply();
  }
  private void drop(String id) {
    JSONArray a = servers(), out = new JSONArray();
    for (int i = 0; i < a.length(); i++) if (!a.optJSONObject(i).optString("id").equals(id)) out.put(a.optJSONObject(i));
    box.edit().putString("servers", out.toString()).apply();
  }
  private static void put(JSONObject o, String k, Object v) { try { o.put(k, v); } catch (JSONException ignored) {} }
  private static List<String> list(JSONArray a) { List<String> l = new ArrayList<>(); if (a != null) for (int i = 0; i < a.length(); i++) l.add(a.optString(i)); return l; }

  // ── 화면 조각 ──
  private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }
  private Drawable round(int color, float r, boolean press) {
    GradientDrawable g = new GradientDrawable(); g.setColor(color); g.setCornerRadius(dp(r));
    return press ? new RippleDrawable(ColorStateList.valueOf(0x33ffffff), g, null) : g;
  }
  private TextView text(String t, float size, int color, boolean bold) {
    TextView v = new TextView(this); v.setText(t); v.setTextSize(size); v.setTextColor(color); v.setLineSpacing(0, 1.25f); v.setIncludeFontPadding(false);
    if (bold) v.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
    if (Build.VERSION.SDK_INT >= 33) v.setLineBreakWordStyle(android.graphics.text.LineBreakConfig.LINE_BREAK_WORD_STYLE_PHRASE);
    return v;
  }
  private TextView button(String t, boolean main, Runnable go) {
    TextView v = text(t, 17, main ? ON : FG, true); v.setGravity(Gravity.CENTER); v.setMinHeight(dp(54)); v.setBackground(round(main ? KEY : UP, 27, true)); v.setPadding(dp(20), 0, dp(20), 0);
    v.setClickable(true); v.setFocusable(true); v.setOnClickListener(x -> go.run());
    v.setAccessibilityDelegate(new View.AccessibilityDelegate() { @Override public void onInitializeAccessibilityNodeInfo(View h, android.view.accessibility.AccessibilityNodeInfo i) { super.onInitializeAccessibilityNodeInfo(h, i); i.setClassName("android.widget.Button"); } });
    return v;
  }
  private LinearLayout column() { LinearLayout c = new LinearLayout(this); c.setOrientation(LinearLayout.VERTICAL); return c; }
  private LinearLayout.LayoutParams row(int top) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2); p.topMargin = dp(top); return p; }
  private void show(String name, View v) {
    page = name; turn++;
    if (scan != null) { scan.stop(); scan = null; }
    if (!name.equals("web") && !name.equals("wait") && !name.equals("fail")) leave();
    // 이미 놓인 화면(안내 뒤에서 준비한 웹 화면)은 그대로 두고 나머지만 치운다. 뗐다 붙이면 깜빡인다
    for (int i = root.getChildCount() - 1; i >= 0; i--) if (root.getChildAt(i) != v) root.removeViewAt(i);
    if (v.getParent() == null) root.addView(v, new FrameLayout.LayoutParams(-1, -1));
    bars(BG, false);
    View f = getCurrentFocus(); if (f == null) ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(root.getWindowToken(), 0);
  }
  /** 큰 제목과 아래쪽 단추로 된 화면 */
  private LinearLayout sheet(String name, String title, boolean back) {
    ScrollView s = new ScrollView(this); s.setFillViewport(true); s.setVerticalScrollBarEnabled(false);
    LinearLayout c = column(); c.setPadding(dp(24), dp(back ? 8 : 72), dp(24), dp(24));
    FrameLayout mid = new FrameLayout(this); FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(Math.min(getResources().getDisplayMetrics().widthPixels, dp(480)), -1, Gravity.CENTER_HORIZONTAL); mid.addView(c, p); s.addView(mid);
    if (back) { TextView b = text("‹", 34, FG, false); b.setGravity(Gravity.CENTER); b.setContentDescription("뒤로"); b.setBackground(round(BG, 24, true)); b.setOnClickListener(x -> home()); LinearLayout.LayoutParams q = new LinearLayout.LayoutParams(dp(48), dp(48)); q.leftMargin = -dp(14); q.bottomMargin = dp(16); c.addView(b, q); }
    c.addView(text(title, 28, FG, true));
    show(name, s);
    return c;
  }
  private void bars(int color, boolean light) {
    Window w = getWindow(); w.setStatusBarColor(color); w.setNavigationBarColor(color); root.setBackgroundColor(color);
    int f = light ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0;
    w.getDecorView().setSystemUiVisibility(f);
  }

  // ── 서버 목록 ──
  private void home() {
    now = null; JSONArray a = servers();
    LinearLayout c = sheet("home", a.length() == 0 ? "리스가 켜진\n컴퓨터에 연결하기" : "서버", false);
    for (int i = 0; i < a.length(); i++) {
      JSONObject s = a.optJSONObject(i);
      LinearLayout r = new LinearLayout(this); r.setGravity(Gravity.CENTER_VERTICAL); r.setBackground(round(UP, 24, true)); r.setMinimumHeight(dp(72)); r.setPadding(dp(20), dp(8), dp(8), dp(8)); r.setOnClickListener(x -> open(s));
      TextView n = text(s.optString("name", "리스"), 17, FG, true); r.addView(n, new LinearLayout.LayoutParams(0, -2, 1));
      TextView x = text("빼기", 15, SOFT, true); x.setGravity(Gravity.CENTER); x.setMinHeight(dp(48)); x.setMinWidth(dp(56)); x.setBackground(round(UP, 24, true));
      x.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage(s.optString("name") + "\n이 폰에서 뺄까요? 다시 쓰려면 새로 연결해야 해요.").setPositiveButton("빼기", (d, k) -> { drop(s.optString("id")); home(); }).setNegativeButton("그대로 두기", null).show());
      r.addView(x); c.addView(r, row(i == 0 ? 24 : 12));
    }
    c.addView(new Space(this), new LinearLayout.LayoutParams(1, 0, 1));
    c.addView(button("QR 비추기", true, this::camera), row(32));
    c.addView(button("코드 넣기", false, () -> code("")), row(12));
  }

  // ── QR ──
  private void camera() {
    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[] {Manifest.permission.CAMERA}, ASK_CAM); return; }
    FrameLayout f = new FrameLayout(this); f.setBackgroundColor(Color.BLACK);
    TextView say = text("", 17, FG, true); say.setGravity(Gravity.CENTER); say.setPadding(dp(24), dp(16), dp(24), dp(16));
    Scan s = new Scan(this, t -> {
      Matcher m = Pattern.compile("^(https?)://([^/]+)/__parlor/pair#([0-9A-Za-z]{8})(?:\\.([\\w-]{22}))?(?:\\.([\\w.:/,-]+))?$").matcher(t.trim());
      if (!m.matches()) { say.setText("Dusk Parlor의 QR이 아니에요"); return false; }
      List<String> to = new ArrayList<>(); String far = ""; to.add(m.group(1).equals("https") ? "https://" + m.group(2) : m.group(2));
      if (m.group(5) != null) for (String x : m.group(5).split(",")) if (x.startsWith("a:")) to.add(x.substring(2)); else far = x.startsWith("ws:") ? "ws://" + x.substring(3) : "wss://" + x;
      join(to, m.group(4), m.group(3).toUpperCase(Locale.ROOT), far); return true;
    }, () -> code("카메라를 열지 못했어요. 코드를 넣어 주세요."));
    f.addView(s, new FrameLayout.LayoutParams(-1, -1));
    int w = dp(248); GradientDrawable g = new GradientDrawable(); g.setCornerRadius(dp(36)); g.setStroke(dp(4), KEY); View frame = new View(this); frame.setBackground(g); f.addView(frame, new FrameLayout.LayoutParams(w, w, Gravity.CENTER));
    f.addView(say, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
    LinearLayout c = column(); c.setPadding(dp(24), 0, dp(24), dp(24)); c.addView(button("코드 넣기", false, () -> code("")), row(0)); f.addView(c, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
    show("scan", f); scan = s;
  }
  @Override public void onRequestPermissionsResult(int k, String[] p, int[] r) {
    boolean ok = r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED;
    if (k == ASK_CAM) { if (ok) camera(); else code("카메라를 쓸 수 없어서 코드로 연결해요."); }
    if (k == ASK_SAVE && saveLater != null) { String[] s = saveLater; saveLater = null; if (ok) save(s[0], s[1], s[2]); else toast("저장하지 못했어요"); }
  }

  // ── 8자리 코드 ──
  private EditText field(String hint, boolean big) {
    EditText e = new EditText(this); e.setHint(hint); e.setHintTextColor(0x99b0b6c8); e.setTextColor(FG); e.setTextSize(big ? 26 : 17); e.setBackground(round(UP, big ? 32 : 27, false)); e.setMinimumHeight(dp(big ? 64 : 54)); e.setPadding(dp(20), 0, dp(20), 0); e.setSingleLine(true);
    if (big) { e.setGravity(Gravity.CENTER); e.setTypeface(Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)); e.setLetterSpacing(.12f); }
    return e;
  }
  private void code(String why) {
    LinearLayout c = sheet("code", "연결 코드", true);
    EditText e = field("8자리", true);
    e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
    e.setFilters(new InputFilter[] {new InputFilter.AllCaps(), (s, a, b, d, x, y) -> { String o = s.subSequence(a, b).toString().replaceAll("[^0-9A-Za-z]", ""); return o.length() == b - a ? null : o; }, new InputFilter.LengthFilter(8)});
    c.addView(e, row(24));
    LinearLayout where = column(); c.addView(where, row(24));
    TextView err = text(why, 15, why.isEmpty() ? SOFT : RED, false); err.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE); c.addView(err, row(16));
    c.addView(new Space(this), new LinearLayout.LayoutParams(1, 0, 1));
    EditText addr = field("risu.example.com", false); addr.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
    JSONObject[] pick = new JSONObject[1];
    Runnable go = () -> {
      String code = e.getText().toString().toUpperCase(Locale.ROOT);
      if (code.length() != 8) { err.setTextColor(RED); err.setText("코드는 8자리예요"); return; }
      String a = addr.getText().toString().trim().replaceAll("/.*$", "");
      if (pick[0] != null) join(one(pick[0].optString("route")), pick[0].optString("pin"), code, null);
      else if (!Where.RELAY.isEmpty()) join(one(null), null, code, null);
      else if (addr.getText().toString().trim().startsWith("https://")) join(one(addr.getText().toString().trim().replaceAll("^(https://[^/]+).*$", "$1")), null, code, null);
      else if (addr.getText().toString().trim().startsWith("http://")) join(one(addr.getText().toString().trim().substring(7).replaceAll("/.*$", "")), null, code, null);
      else if (a.contains(".") && a.contains(":")) join(one(a), null, code, null);
      else if (a.matches("(?i)[\\w-]+(\\.[\\w-]+)*\\.[a-z][\\w-]*(/.*)?")) join(one("https://" + a.replaceAll("/.*$", "")), null, code, null); // 도메인만 넣었을 때
      else { err.setTextColor(RED); err.setText("도메인이나 192.168.0.10:7777처럼 넣어 주세요"); }
    };
    c.addView(button("연결하기", true, go), row(24));
    e.setImeOptions(EditorInfo.IME_ACTION_GO); e.setOnEditorActionListener((v, k, ev) -> { go.run(); return true; });
    Runnable[] look = new Runnable[1]; int mine = turn;
    look[0] = () -> {
      boolean show = Where.RELAY.isEmpty() || !why.isEmpty(); // 보통은 코드만 넣으면 된다. 안 됐을 때만 서버를 고르게 한다
      where.removeAllViews(); if (show) where.addView(text("같은 와이파이에서 서버를 찾는 중", 15, SOFT, false));
      Net.POOL.execute(() -> { List<JSONObject> l = Net.find(1500, null); runOnUiThread(() -> {
        if (turn != mine) return;
        where.removeAllViews(); pick[0] = l.isEmpty() || !show && l.size() > 1 ? null : l.get(0);
        if (!show || l.isEmpty() && !Where.RELAY.isEmpty()) return;
        if (l.isEmpty()) { where.addView(text("서버를 찾지 못했어요. 주소를 넣어 주세요.", 15, SOFT, false)); if (addr.getParent() != null) ((ViewGroup) addr.getParent()).removeView(addr); where.addView(addr, row(8)); where.addView(button("다시 찾기", false, look[0]), row(12)); return; }
        where.addView(text(l.size() == 1 ? "연결할 서버" : "연결할 서버를 골라 주세요", 15, SOFT, false));
        List<TextView> all = new ArrayList<>();
        for (JSONObject s : l) {
          TextView v = button(s.optString("name") + "\n" + s.optString("route"), false, () -> {}); v.setTextSize(16); v.setPadding(dp(20), dp(12), dp(20), dp(12)); all.add(v);
          Runnable paint = () -> { for (TextView t : all) { boolean on = l.get(all.indexOf(t)) == pick[0]; t.setTextColor(on ? KEY : FG); t.setSelected(on); } };
          v.setOnClickListener(x -> { pick[0] = s; paint.run(); }); where.addView(v, row(8)); paint.run();
        }
      }); });
    };
    look[0].run();
    e.requestFocus(); e.postDelayed(() -> { if (turn == mine) ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).showSoftInput(e, 0); }, 250);
  }

  private static List<String> one(String s) { return s == null ? new ArrayList<>() : new ArrayList<>(Collections.singletonList(s)); }
  /** known은 아는 길들(집 안 주소, 열어 둔 포트, 도메인), far는 QR에 든 중계. 코드만 넣었으면 far가 null이고, 중계에 그 코드의 서버를 물어본다 */
  private void join(List<String> known, String pin, String code, String far) {
    wait("연결하는 중"); int mine = turn;
    String name = Settings(); boolean near = near();
    Net.POOL.execute(() -> {
      String bad = null; JSONObject s = null; String key = pin, over = far == null ? "" : far; List<String> to = known;
      try {
        if (far == null && !Where.RELAY.isEmpty()) try {
          JSONObject f = Far.find(Where.RELAY, code);
          if (f != null) { over = Where.RELAY; if (!f.getString("pin").equals(key)) { key = f.getString("pin"); to = one(null); } }
        } catch (IOException ignored) {} // 중계에 못 닿아도 같은 와이파이면 이어질 수 있다
        if (to.isEmpty() && over.isEmpty()) throw new Net.Refused(401);
        String via = to.isEmpty() ? null : to.get(0);
        if (key != null && (via = Net.seek(to, key, over, near, 3000)) == null) throw new IOException("닿지 못함");
        s = Net.pair(via, key, code, name);
        List<String> lan = list(s.optJSONArray("lan")), w = list(s.optJSONArray("web")); to = new ArrayList<>(to); to.remove(via); to.add(0, via);
        for (int i = to.size() - 1; i >= 0; i--) { String r = to.get(i); if (r.startsWith("far:")) continue; List<String> l = r.startsWith("https://") ? w : lan; l.remove(r); l.add(0, r); }
        s.put("lan", new JSONArray(lan)).put("web", new JSONArray(w));
        if (s.optString("far").isEmpty()) s.put("far", over);
      } catch (Net.Refused e) { bad = e.code == 429 ? "잠깐 쉬었다가 다시 해 주세요." : e.code == 401 ? "코드가 맞지 않거나 시간이 지났어요. 새 코드를 받아 주세요." : "서버가 받아 주지 않았어요(" + e.code + ")."; }
      catch (Exception e) { bad = String.valueOf(e).contains("지문") ? "QR을 만든 서버와 다른 서버가 답했어요. 연결하지 않았어요." : home(to, over) ? "서버에 닿지 못했어요. 폰과 컴퓨터가 같은 와이파이에 있는지 확인해 주세요." : "서버에 닿지 못했어요. 폰이 인터넷에 이어져 있고 컴퓨터가 켜져 있는지 확인해 주세요."; }
      String b = bad; JSONObject got = s;
      runOnUiThread(() -> { if (turn != mine) return; if (b != null) code(b); else { keep(got); open(got); } });
    });
  }
  /** 집 안에서만 통하는 길뿐인지 */
  private static boolean home(List<String> to, String far) { if (!far.isEmpty() && !far.startsWith("ws://")) return false; for (String r : to) if (!Net.inside(r)) return false; return true; }
  /** 집 안 길을 찾아볼 만한 망인지. 모바일 데이터뿐이면 찾지 않고 바로 바깥 길로 간다 */
  private boolean near() {
    ConnectivityManager cm = getSystemService(ConnectivityManager.class); NetworkCapabilities c = cm.getNetworkCapabilities(cm.getActiveNetwork());
    return c == null || !c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) || c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
  }
  private String Settings() { String n = android.provider.Settings.Global.getString(getContentResolver(), "device_name"); return n == null || n.isEmpty() ? Build.MANUFACTURER + " " + Build.MODEL : n; }

  private void wait(String t) {
    LinearLayout c = column(); c.setGravity(Gravity.CENTER);
    ProgressBar p = new ProgressBar(this); p.setIndeterminateTintList(ColorStateList.valueOf(KEY)); c.addView(p, new LinearLayout.LayoutParams(dp(40), dp(40)));
    TextView v = text(t, 17, SOFT, false); v.setGravity(Gravity.CENTER); c.addView(v, row(16));
    c.setAlpha(0); c.animate().alpha(1).setStartDelay(700).setDuration(150); // 금방 들어가면 아무것도 보이지 않게 한다
    show("wait", c);
  }

  // ── 리스 열기 ──
  private void open(JSONObject s) {
    leave(); now = s; box.edit().putString("last", s.optString("id")).apply();
    wait(s.optString("name")); boolean near = near();
    FutureTask<String> way = new FutureTask<>(() -> Net.seek(ways(s), s.optString("pin"), s.optString("far"), near, 2500));
    Net.POOL.execute(way); enter(s, way);
  }
  /** 아는 길들: 집 안 주소와 열어 둔 포트, 도메인 */
  private static List<String> ways(JSONObject s) { List<String> l = list(s.optJSONArray("lan")); l.addAll(list(s.optJSONArray("web"))); return l; }
  /**
   * way는 찾고 있는 길. 길을 찾는 동안 웹 화면도 안내 뒤에서 함께 준비해, 닿자마자 그려지게 한다.
   * 웹 화면은 늘 폰 안의 통로만 보므로, 길이 바뀌어도 화면은 그대로 이어진다
   */
  private void enter(JSONObject s, Future<String> way) {
    int mine = turn;
    try {
      tunnel = new Net.Tunnel(s.optInt("local"), s.optString("pin"), ways(s), s.optString("far"), this::near, way, r -> runOnUiThread(() -> moved(s, r))); origin = "http://127.0.0.1:" + tunnel.door.getLocalPort();
    } catch (IOException e) { fail(); return; }
    web(s);
    Net.POOL.execute(() -> {
      String g = null; try { g = way.get(); } catch (ExecutionException | InterruptedException ignored) {}
      String good = g;
      runOnUiThread(() -> {
        if (turn != mine) return;
        if (good == null) { leave(); fail(); return; }
        moved(s, good); show("web", web);
        root.postDelayed(() -> { if (now == s && tunnel != null) Net.POOL.execute(() -> refresh(s, good)); }, 5000);
      });
    });
  }
  /** 서버가 지금 쓰는 주소들을 적어 둔다. 집 주소나 중계가 바뀌어도 다음에 그냥 들어가게 한다 */
  private void refresh(JSONObject s, String route) {
    try {
      JSONObject w = Net.where(route, s.optString("pin"), s.optString("key"));
      runOnUiThread(() -> {
        if (byId(s.optString("id")) == null) return;
        List<String> lan = list(w.optJSONArray("lan")); for (String r : list(s.optJSONArray("lan"))) if (!lan.contains(r) && lan.size() < 8) lan.add(r);
        put(s, "lan", new JSONArray(lan)); put(s, "far", w.optString("far")); put(s, "name", w.optString("name", s.optString("name")));
        List<String> web = list(w.optJSONArray("web")); for (String u : list(s.optJSONArray("web"))) if (!web.contains(u) && web.size() < 4) web.add(u); // 옛 주소도 몇 개는 남겨 둔다. 쓰기 전에 우리 서버인지 늘 확인한다
        put(s, "web", new JSONArray(web));
        keep(s);
      });
    } catch (IOException | JSONException ignored) {}
  }
  /** 컴퓨터의 주소가 바뀌었으면 적어 두어 다음부터 바로 들어가게 한다 */
  private void moved(JSONObject s, String route) {
    List<String> lan = list(s.optJSONArray("lan"));
    if (route.startsWith("far:") || route.startsWith("https://") || lan.contains(route) || byId(s.optString("id")) == null) return;
    lan.add(0, route); while (lan.size() > 8) lan.remove(8);
    put(s, "lan", new JSONArray(lan)); keep(s);
  }
  /** 닿을 때까지 저절로 다시 해 보고, 닿으면 바로 들어간다. */
  private void fail() {
    JSONObject s = now;
    LinearLayout c = sheet("fail", "서버를\n기다리고 있어요", false); int mine = turn;
    c.addView(text(home(ways(s), s.optString("far")) ? "컴퓨터가 켜져 있고 폰과 같은 와이파이에 있으면 저절로 들어가요." : "컴퓨터가 켜지고 인터넷에 이어지면 저절로 들어가요.", 17, SOFT, false), row(16));
    LinearLayout m = column(); m.setGravity(Gravity.CENTER); ProgressBar p = new ProgressBar(this); p.setIndeterminateTintList(ColorStateList.valueOf(KEY)); m.addView(p, new LinearLayout.LayoutParams(dp(40), dp(40)));
    c.addView(m, new LinearLayout.LayoutParams(-1, 0, 1));
    c.addView(button("서버 목록", false, this::home), row(12));
    retry(s, mine);
  }
  private void retry(JSONObject s, int mine) {
    root.postDelayed(() -> {
      if (turn != mine || !front) return; // 앱이 뒤에 있을 때는 쉬고, 앞으로 오면 onStart가 다시 연다
      boolean near = near();
      Net.POOL.execute(() -> {
        String good = Net.seek(ways(s), s.optString("pin"), s.optString("far"), near, 2500);
        runOnUiThread(() -> { if (turn != mine) return; if (good != null) { FutureTask<String> way = new FutureTask<>(() -> good); way.run(); enter(s, way); } else retry(s, mine); });
      });
    }, 1500);
  }
  private void leave() {
    if (web != null) { WebView w = web; web = null; root.removeView(w); w.stopLoading(); w.destroy(); }
    if (tunnel != null) { Net.Tunnel t = tunnel; tunnel = null; Net.POOL.execute(t::close); }
  }

  private void web(JSONObject s) {
    CookieManager cm = CookieManager.getInstance(); cm.setAcceptCookie(true);
    WebView w = new WebView(this); w.setBackgroundColor(BG); w.setOverScrollMode(View.OVER_SCROLL_NEVER); w.setVerticalScrollBarEnabled(false); w.setHorizontalScrollBarEnabled(false);
    WebSettings o = w.getSettings(); o.setJavaScriptEnabled(true); o.setDomStorageEnabled(true); o.setMediaPlaybackRequiresUserGesture(false); o.setTextZoom(100); o.setAllowFileAccess(false); o.setAllowContentAccess(false); o.setSupportZoom(false);
    w.addJavascriptInterface(new Bridge(), "ParlorApp");
    w.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) {
        String u = q.getUrl().toString(); if (u.startsWith(origin + "/")) return false;
        if (q.isForMainFrame() && u.matches("(?i)^(https?|mailto):.*")) try { startActivity(new Intent(Intent.ACTION_VIEW, q.getUrl())); } catch (ActivityNotFoundException ignored) {}
        return true;
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest q, WebResourceError e) { if (q.isForMainFrame() && v == web) { leave(); fail(); } }
      @Override public void onReceivedHttpError(WebView v, WebResourceRequest q, WebResourceResponse r) { if (q.isForMainFrame() && v == web && r.getStatusCode() >= 500) { leave(); fail(); } }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { if (v == web && now != null) open(now); return true; } // 메모리가 모자라 꺼지면 다시 연다
    });
    w.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = cb;
        // 리스는 .charx처럼 폰이 모르는 확장자를 받으므로 종류를 가리지 않고 보여 준다
        Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
        try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picking = null; toast("파일을 고를 앱이 없어요"); return false; }
        return true;
      }
    });
    w.setDownloadListener((u, ua, cd, type, len) -> save(u, URLUtil.guessFileName(u, cd, type), type));
    web = w; root.addView(w, 0, new FrameLayout.LayoutParams(-1, -1)); // 길을 찾을 때까지는 안내 뒤에 있는다
    cm.setCookie(origin, "parlor_session=" + s.optString("key") + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000", k -> { if (web == w) w.loadUrl(origin + "/__parlor/"); });
  }
  @Override protected void onActivityResult(int k, int r, Intent d) {
    if (k != PICK || picking == null) return;
    Uri[] out = null;
    if (r == RESULT_OK && d != null) { ClipData c = d.getClipData(); if (c != null) { out = new Uri[c.getItemCount()]; for (int i = 0; i < out.length; i++) out[i] = c.getItemAt(i).getUri(); } else if (d.getData() != null) out = new Uri[] {d.getData()}; }
    picking.onReceiveValue(out); picking = null;
  }

  /** 웹 화면이 앱에 부탁하는 것 */
  private final class Bridge {
    @JavascriptInterface public void home() { runOnUiThread(() -> { if (page.equals("web")) { box.edit().remove("last").apply(); Main.this.home(); } }); }
    @JavascriptInterface public void copy(String t) { runOnUiThread(() -> { getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("리스", t)); if (Build.VERSION.SDK_INT < 33) toast("복사했어요"); }); }
    @JavascriptInterface public String paste() { ClipData c = getSystemService(ClipboardManager.class).getPrimaryClip(); return c == null || c.getItemCount() == 0 ? "" : String.valueOf(c.getItemAt(0).coerceToText(Main.this)); }
    @JavascriptInterface public void bars(String color, boolean light) { runOnUiThread(() -> { try { if (page.equals("web")) Main.this.bars(Color.parseColor(color), light); } catch (IllegalArgumentException ignored) {} }); }
  }

  // ── 내려받기 ──
  private void save(String u, String name, String type) {
    if (!u.startsWith(origin + "/")) return;
    if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) { saveLater = new String[] {u, name, type}; requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, ASK_SAVE); return; }
    String ck = CookieManager.getInstance().getCookie(u);
    Net.POOL.execute(() -> {
      String say = "저장하지 못했어요";
      try {
        HttpURLConnection h = (HttpURLConnection) new URL(u).openConnection(); if (ck != null) h.setRequestProperty("Cookie", ck);
        String real = name; Matcher m = Pattern.compile("filename\\*=UTF-8''([^;]+)", Pattern.CASE_INSENSITIVE).matcher(String.valueOf(h.getHeaderField("Content-Disposition"))); if (m.find()) real = Uri.decode(m.group(1));
        real = real.replaceAll("[/\\\\\\x00-\\x1f]", "_");
        if (h.getResponseCode() != 200) throw new IOException();
        if (Build.VERSION.SDK_INT >= 29) {
          ContentValues v = new ContentValues(); v.put(MediaStore.Downloads.DISPLAY_NAME, real); v.put(MediaStore.Downloads.IS_PENDING, 1);
          Uri to = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v); if (to == null) throw new IOException();
          try (InputStream i = h.getInputStream(); OutputStream o = getContentResolver().openOutputStream(to)) { copy(i, o); } catch (IOException e) { getContentResolver().delete(to, null, null); throw e; }
          v.clear(); v.put(MediaStore.Downloads.IS_PENDING, 0); getContentResolver().update(to, v, null, null);
        } else {
          File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS); dir.mkdirs(); File f = new File(dir, real);
          for (int n = 1; f.exists(); n++) f = new File(dir, n + "-" + real);
          try (InputStream i = h.getInputStream(); OutputStream o = new FileOutputStream(f)) { copy(i, o); }
        }
        say = "다운로드 폴더에 저장했어요: " + real;
      } catch (IOException ignored) {}
      String t = say; runOnUiThread(() -> toast(t));
    });
  }
  private static void copy(InputStream i, OutputStream o) throws IOException { byte[] b = new byte[65536]; for (int n; (n = i.read(b)) > 0; ) o.write(b, 0, n); }
  private void toast(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }
}
