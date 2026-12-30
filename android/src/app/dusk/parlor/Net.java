package app.dusk.parlor;

import android.util.Base64;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import javax.net.ssl.*;
import org.json.*;

/** 서버와 이야기하는 일: 찾기, 연결 코드 내기, 지문이 맞는 암호화 연결. */
final class Net {
  static final int FIND_PORT = 47777;
  static final ExecutorService POOL = Executors.newCachedThreadPool(r -> { Thread t = new Thread(r); t.setDaemon(true); return t; });

  static class Refused extends IOException { final int code; Refused(int c) { super("답 " + c); code = c; } }

  /** 서버의 인증서 지문을 본다. pin이 있으면 다를 때 끊는다. */
  private static final class Pin implements X509TrustManager {
    final String want; String got;
    Pin(String want) { this.want = want; }
    public void checkClientTrusted(X509Certificate[] c, String a) throws CertificateException { throw new CertificateException(); }
    public void checkServerTrusted(X509Certificate[] c, String a) throws CertificateException {
      try {
        byte[] h = MessageDigest.getInstance("SHA-256").digest(c[0].getEncoded());
        got = Base64.encodeToString(Arrays.copyOf(h, 16), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
      } catch (NoSuchAlgorithmException e) { throw new CertificateException(e); }
      if (want != null && !want.isEmpty() && !want.equals(got)) throw new CertificateException("지문이 달라요");
    }
    public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
  }

  /** 지문이 맞는 암호화 연결을 연다. seen[0]에 본 지문을 적는다. */
  static Socket open(String route, String pin, int ms, String[] seen) throws IOException {
    if (route.startsWith("far:")) { // 중계를 거쳐서. 쓰던 연결이 죽어 있었으면 버리고 한 번 더
      String url = route.substring(4);
      try { return secure(Far.dial(url, pin, ms), pin, seen); }
      catch (SSLException | Far.Asleep e) { throw e; }
      catch (IOException e) { Far.drop(url, pin, null); return secure(Far.dial(url, pin, ms), pin, seen); }
    }
    if (route.startsWith("https://")) return web(route, ms);
    int k = route.lastIndexOf(':');
    return reach(route.substring(0, k), Integer.parseInt(route.substring(k + 1)), ms, (raw) -> secure(raw, pin, seen));
  }
  /** 도메인마다 마지막으로 통한 주소. 앱을 껐다 켜도 남게 Main이 적어 둔다(learned) */
  static final Map<String, InetAddress> KNOWN = new ConcurrentHashMap<>();
  static volatile Runnable learned = () -> {};
  private interface Talk { Socket over(Socket raw) throws IOException; }
  /**
   * 이름으로 주소를 찾아 잇는다. 이름을 묻는 신호가 한 번 사라지면 안드로이드는 5초 뒤에야 다시 물으므로(앱을 켠 직후에 실제로 그랬다),
   * 늦으면 지난번에 통한 주소로 먼저 잇는다. 그 주소의 주인이 바뀌었으면 talk의 인증서·지문 확인에서 걸리고, 그때는 찾은 주소로 다시 잇는다.
   */
  private static Socket reach(String host, int port, int ms, Talk talk) throws IOException {
    if (host.matches("[\\d.]+")) return talk.over(plug(InetAddress.getByName(host), port, ms));
    InetAddress was = KNOWN.get(host);
    Future<InetAddress> ask = POOL.submit(() -> InetAddress.getByName(host));
    InetAddress a = found(ask, was == null ? 8000 : 200);
    // 바로 '없다'고 하면 앱으로 막 돌아와 인터넷이 아직 안 열린 것일 수 있다. 이때 이으면 실패하지도 않고 1초 넘게 매달리므로 이름부터 몇 번 더 묻는다
    for (int k = 0; k < 4 && a == null && ask.isDone(); k++) {
      try { Thread.sleep(80); } catch (InterruptedException e) { break; }
      ask = POOL.submit(() -> InetAddress.getByName(host)); a = found(ask, was == null ? 8000 : 200);
    }
    if (a == null && was != null) try { return talk.over(plug(was, port, Math.min(ms, 3000))); }
    catch (IOException e) { a = found(ask, 8000); if (a == null || a.equals(was)) throw e; }
    if (a == null) throw new UnknownHostException(host);
    Socket s = talk.over(plug(a, port, ms));
    if (!a.equals(KNOWN.put(host, a))) learned.run();
    return s;
  }
  private static InetAddress found(Future<InetAddress> ask, int ms) {
    try { return ask.get(ms, TimeUnit.MILLISECONDS); } catch (ExecutionException | TimeoutException | InterruptedException e) { return null; }
  }
  private static Socket plug(InetAddress a, int port, int ms) throws IOException {
    Socket raw = new Socket();
    try { raw.setTcpNoDelay(true); raw.connect(new InetSocketAddress(a, port), ms); return raw; } catch (IOException e) { raw.close(); throw e; }
  }
  /** 보통 웹 주소처럼 인증서를 확인하는 연결. 앞단 서버나 터널 너머에 있는 것이 우리 서버인지는 hello가 확인한다 */
  static Socket web(String origin, int ms) throws IOException {
    URI u = URI.create(origin); int port = u.getPort() > 0 ? u.getPort() : 443;
    return reach(u.getHost(), port, ms, (raw) -> {
      try {
        raw.setSoTimeout(8000);
        SSLSocket s = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(raw, u.getHost(), port, true);
        SSLParameters p = s.getSSLParameters(); p.setEndpointIdentificationAlgorithm("HTTPS"); s.setSSLParameters(p); s.startHandshake(); s.setSoTimeout(0);
        return s;
      } catch (IOException e) { raw.close(); throw e; } catch (RuntimeException e) { raw.close(); throw new IOException(e); }
    });
  }
  /** 미리 이어 둔 연결. 확인하느라 이은 것을 버리지 않고 화면이 쓴다(새로 이으면 왕복 세 번이 더 든다). 20초가 지나면 버린다 */
  private static final Map<String, Deque<Socket>> SPARE = new HashMap<>();
  private static void keep(String route, Socket s) {
    synchronized (SPARE) { Deque<Socket> d = SPARE.get(route); if (d == null) SPARE.put(route, d = new ArrayDeque<>()); d.add(s); }
    POOL.execute(() -> { try { Thread.sleep(20000); } catch (InterruptedException ignored) {} boolean mine; synchronized (SPARE) { Deque<Socket> d = SPARE.get(route); mine = d != null && d.remove(s); } if (mine) try { s.close(); } catch (IOException ignored) {} });
  }
  private static Socket take(String route) { synchronized (SPARE) { Deque<Socket> d = SPARE.get(route); return d == null ? null : d.poll(); } }
  private static List<Socket> drain() { List<Socket> all = new ArrayList<>(); synchronized (SPARE) { for (Deque<Socket> d : SPARE.values()) all.addAll(d); SPARE.clear(); } return all; }
  /** 도메인 뒤에 있는 것이 지문이 맞는 그 서버인지. 주소의 주인이 바뀌었으면 기기 열쇠를 보내기 전에 여기서 멈춘다 */
  private static void hello(String origin, String pin, int ms) throws IOException {
    byte[] r = new byte[24]; new SecureRandom().nextBytes(r); String n = Base64.encodeToString(r, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    Socket s = web(origin, ms); boolean kept = false;
    try {
      s.setSoTimeout(8000);
      s.getOutputStream().write(("GET /__parlor/hello?n=" + n + " HTTP/1.1\r\nHost: " + origin.substring(8) + "\r\nConnection: keep-alive\r\n\r\n").getBytes("UTF-8"));
      boolean[] whole = new boolean[1]; JSONObject j = answer(s, whole); byte[] raw = Base64.decode(j.getString("cert"), Base64.DEFAULT);
      X509Certificate c = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(raw));
      new Pin(pin).checkServerTrusted(new X509Certificate[] {c}, "");
      Signature v = Signature.getInstance("SHA256withECDSA"); v.initVerify(c.getPublicKey()); v.update(("dusk-parlor hello " + n).getBytes("UTF-8"));
      if (!v.verify(Base64.decode(j.getString("sig"), Base64.DEFAULT))) throw new IOException("지문이 달라요");
      if (whole[0]) { s.setSoTimeout(0); kept = true; keep(origin, s); }
    } catch (GeneralSecurityException | JSONException | IllegalArgumentException e) { throw new IOException(e); }
    finally { if (!kept) s.close(); }
  }
  /** 집 안에서만 통하는 주소인지. 도메인, 바깥 IP, Tailscale 주소(100.64~)는 어디서든 두드려 본다 */
  static boolean inside(String route) { return route.matches("(10|192\\.168|169\\.254|172\\.(1[6-9]|2\\d|3[01]))\\..*"); }

  private static Socket secure(Socket raw, String pin, String[] seen) throws IOException {
    try {
      raw.setSoTimeout(5000);
      Pin p = new Pin(pin);
      SSLContext c = SSLContext.getInstance("TLS");
      c.init(null, new TrustManager[] {p}, null);
      SSLSocket s = (SSLSocket) c.getSocketFactory().createSocket(raw, "dusk-parlor", raw.getPort(), true);
      s.startHandshake();
      s.setSoTimeout(0);
      if (seen != null) seen[0] = p.got;
      return s;
    } catch (GeneralSecurityException e) { raw.close(); throw new IOException(e); } catch (IOException e) { raw.close(); throw e; }
  }

  private static JSONObject read(InputStream in) throws IOException, JSONException {
    ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] f = new byte[8192];
    for (int n; (n = in.read(f)) > 0; ) { b.write(f, 0, n); if (b.size() > 1 << 20) throw new IOException("답이 너무 길어요"); }
    return new JSONObject(b.toString("UTF-8"));
  }

  /** 연결 코드를 내고 서버 정보를 받는다. base는 "주소:포트"거나 "https://도메인". */
  static JSONObject pair(String base, String pin, String code, String name) throws IOException, JSONException {
    byte[] body = new JSONObject().put("code", code).put("name", name).put("app", 1).toString().getBytes("UTF-8");
    if (base.startsWith("https://")) {
      HttpURLConnection h = (HttpURLConnection) new URL(base + "/__parlor/pair").openConnection();
      h.setConnectTimeout(6000); h.setReadTimeout(10000); h.setRequestMethod("POST"); h.setDoOutput(true); h.setRequestProperty("Content-Type", "application/json");
      try { h.getOutputStream().write(body); if (h.getResponseCode() != 200) throw new Refused(h.getResponseCode()); return read(h.getInputStream()); } finally { h.disconnect(); }
    }
    String[] seen = new String[1];
    try (Socket s = open(base, pin, 5000, seen)) {
      s.setSoTimeout(10000);
      OutputStream o = s.getOutputStream();
      o.write(("POST /__parlor/pair HTTP/1.0\r\nHost: dusk-parlor\r\nContent-Type: application/json\r\nContent-Length: " + body.length + "\r\n\r\n").getBytes("UTF-8"));
      o.write(body); o.flush();
      JSONObject j = answer(s);
      j.put("pin", seen[0]); // 방금 실제로 본 지문을 믿고 다음부터 이것만 받는다
      return j;
    }
  }

  private static JSONObject answer(Socket s) throws IOException, JSONException { return answer(s, new boolean[1]); }
  /** whole: 답을 끝까지 딱 맞게 읽었고 서버가 끊지 않겠다고 해서, 이 연결을 이어서 써도 되는지 */
  private static JSONObject answer(Socket s, boolean[] whole) throws IOException, JSONException {
    InputStream in = new BufferedInputStream(s.getInputStream());
    StringBuilder head = new StringBuilder();
    while (head.indexOf("\r\n\r\n") < 0) { int c = in.read(); if (c < 0 || head.length() > 16384) throw new IOException("답이 끊겼어요"); head.append((char) c); }
    int status = Integer.parseInt(head.substring(9, 12));
    if (status != 200) throw new Refused(status);
    boolean stay = !Pattern.compile("(?im)^connection:.*close").matcher(head).find();
    java.util.regex.Matcher m = Pattern.compile("(?im)^content-length: *(\\d{1,7})").matcher(head);
    if (m.find()) { byte[] b = new byte[Math.min(Integer.parseInt(m.group(1)), 1 << 20)]; new DataInputStream(in).readFully(b); whole[0] = stay; return new JSONObject(new String(b, "UTF-8")); }
    if (!Pattern.compile("(?im)^transfer-encoding:.*chunked").matcher(head).find()) return read(in);
    ByteArrayOutputStream b = new ByteArrayOutputStream(); // 앞단 서버가 토막 내어 보내는 답
    for (;;) {
      StringBuilder l = new StringBuilder(); for (int c; (c = in.read()) != '\n'; ) { if (c < 0 || l.length() > 64) throw new IOException("답이 끊겼어요"); l.append((char) c); }
      String t = l.toString().trim().replaceAll(";.*", ""); if (t.isEmpty()) continue;
      int n = Integer.parseInt(t, 16); if (n == 0) { whole[0] = stay && in.read() == '\r' && in.read() == '\n'; return new JSONObject(b.toString("UTF-8")); } if (n < 0 || b.size() + n > 1 << 20) throw new IOException("답이 너무 길어요");
      byte[] f = new byte[n]; new DataInputStream(in).readFully(f); b.write(f);
    }
  }
  /** 연결된 서버가 지금 쓰는 주소들(집 안, 도메인, 중계)을 물어본다. 다음에 바로 쓰려고 적어 둔다 */
  static JSONObject where(String route, String pin, String key) throws IOException, JSONException {
    try (Socket s = open(route, pin, 5000, null)) {
      s.setSoTimeout(8000);
      s.getOutputStream().write(("GET /__parlor/where HTTP/1.1\r\nHost: " + (route.startsWith("https://") ? route.substring(8) : "dusk-parlor") + "\r\nConnection: close\r\nCookie: parlor_session=" + key + "\r\n\r\n").getBytes("UTF-8"));
      return answer(s);
    }
  }

  /** 같은 와이파이에 있는 서버를 찾는다. only(이름이나 지문)를 주면 그 서버가 답하는 대로 끝낸다. */
  static List<JSONObject> find(int ms, String only) {
    Map<String, JSONObject> out = new LinkedHashMap<>();
    try (DatagramSocket s = new DatagramSocket()) {
      s.setBroadcast(true);
      byte[] q = "DUSK-PARLOR?".getBytes();
      Set<InetAddress> to = new LinkedHashSet<>();
      for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) if (n.isUp() && !n.isLoopback()) for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) to.add(a.getBroadcast());
      to.add(InetAddress.getByName("255.255.255.255"));
      long end = System.currentTimeMillis() + ms, next = 0;
      byte[] b = new byte[2048];
      while (System.currentTimeMillis() < end) {
        if (System.currentTimeMillis() >= next) { for (InetAddress a : to) try { s.send(new DatagramPacket(q, q.length, a, FIND_PORT)); } catch (IOException ignored) {} next = System.currentTimeMillis() + 500; }
        s.setSoTimeout(200);
        DatagramPacket p = new DatagramPacket(b, b.length);
        try { s.receive(p); } catch (SocketTimeoutException e) { continue; }
        try {
          JSONObject j = new JSONObject(new String(b, 0, p.getLength(), "UTF-8"));
          if (j.optInt("parlor") != 1) continue;
          j.put("route", p.getAddress().getHostAddress() + ":" + j.getInt("port"));
          if (!out.containsKey(j.getString("id"))) out.put(j.getString("id"), j);
          if (j.getString("id").equals(only) || j.optString("pin").equals(only)) return Collections.singletonList(j);
        } catch (JSONException ignored) {}
      }
    } catch (IOException ignored) {}
    return only == null ? new ArrayList<>(out.values()) : Collections.emptyList();
  }
  /**
   * 이 서버에 닿는 길을 찾는다. 아는 길을 한꺼번에 두드려 먼저 닿는 것을 쓴다.
   * routes: 집 안 주소, 공유기에서 열어 둔 주소, 도메인("https://"). far: 중계. 컴퓨터의 주소가 바뀌었을 수 있으니 와이파이에서 같은 서버도 함께 찾는다.
   * 집 안 길이 가장 빠르고 중계는 남의 서버를 거치므로 뒤의 것일수록 조금씩 양보한다. near가 거짓(모바일 데이터)이면 집 안 길은 찾지 않는다.
   */
  static String seek(List<String> routes, String pin, String far, boolean near, int ms) {
    ExecutorCompletionService<String> c = new ExecutorCompletionService<>(POOL); int n = 0; long from = System.nanoTime(); boolean out = false, lan = false;
    if (near) for (String r : routes) lan |= inside(r);
    int hold = lan ? 500 : 0; // 집 안 길을 아는 서버일 때만 바깥 길이 양보한다. 없으면 기다릴 까닭이 없다
    boolean more = true;
    for (String r : routes) {
      if (more && r.startsWith("https://")) { more = false; for (int k = 0; k < 2; k++) POOL.execute(() -> { try { keep(r, soon(() -> web(r, 6000))); } catch (Exception ignored) {} }); } // 확인하는 동안 화면이 곧 쓸 연결도 이어 둔다. 확인이 끝나야 쓴다
      boolean web = r.startsWith("https://"), home = !web && inside(r); if (home && !near) continue;
      c.submit(() -> { if (web) { soon(() -> { hello(r, pin, 6000); return r; }); yield(from, hold); } else soon(() -> open(r, pin, home ? ms : 6000, null)).close(); return r; }); n++; out |= !home;
    }
    if (near) { c.submit(() -> { List<JSONObject> l = find(ms, pin); if (l.isEmpty()) throw new IOException(); String r = l.get(0).getString("route"); open(r, pin, ms, null).close(); return r; }); n++; }
    int late = hold + (out ? 500 : 0);
    if (far != null && !far.isEmpty()) { c.submit(() -> { String r = "far:" + far; open(r, pin, 6000, null).close(); yield(from, late); return r; }); n++; out = true; }
    long end = System.currentTimeMillis() + (out ? 13000 : ms + 1500);
    for (int i = 0; i < n; i++) try {
      Future<String> f = c.poll(Math.max(1, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
      if (f == null) return null;
      return f.get();
    } catch (ExecutionException ignored) {} catch (InterruptedException e) { return null; }
    return null;
  }
  /**
   * 앱으로 막 돌아온 순간에는 안드로이드가 아직 인터넷을 열어 주지 않아 0초 만에 실패할 때가 있다(열 번에 한 번쯤). 그대로 두면 집 안 찾기가
   * 끝날 때까지 3초를 기다리게 되므로, 연결조차 못 한 것은 2초 동안 짧은 사이로 다시 해 본다. 지문이 다른 것은 다시 하지 않는다.
   */
  private static <T> T soon(Callable<T> c) throws Exception {
    long end = System.nanoTime() + 2000000000L;
    for (;;) try { return c.call(); } catch (UnknownHostException | SocketException e) { if (System.nanoTime() > end) throw e; Thread.sleep(100); }
  }
  private static void yield(long from, int ms) throws InterruptedException { long left = ms - (System.nanoTime() - from) / 1000000; if (left > 0) Thread.sleep(left); }

  /** 폰 안의 통로. 웹 화면은 127.0.0.1만 보고, 여기서 서버까지 암호화해 나른다. 서버 주소가 바뀌어도 웹 화면은 모른다. */
  static final class Tunnel {
    final ServerSocket door; final String pin, far; final List<String> routes; final java.util.function.Consumer<String> moved; final java.util.function.BooleanSupplier near;
    private final Set<Socket> live = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile String good;
    private volatile Future<String> first; // 처음 들어갈 때 찾고 있는 길

    /** moved: 전과 다른 주소로 이어졌을 때 알려 준다(다음에 바로 쓰게 적어 둔다) */
    Tunnel(int port, String pin, List<String> routes, String far, java.util.function.BooleanSupplier near, Future<String> first, java.util.function.Consumer<String> moved) throws IOException {
      this.pin = pin; this.far = far; this.near = near; this.routes = new CopyOnWriteArrayList<>(routes); this.first = first; this.moved = moved;
      ServerSocket d; InetAddress me = InetAddress.getByName("127.0.0.1");
      try { d = new ServerSocket(port, 50, me); } catch (IOException e) { d = new ServerSocket(0, 50, me); }
      door = d;
      POOL.execute(() -> { while (!door.isClosed()) try { Socket s = door.accept(); POOL.execute(() -> carry(s)); } catch (IOException e) { return; } });
    }
    private Socket up(String[] by) throws IOException {
      Future<String> f = first;
      if (good == null && f != null) {
        try { good = f.get(); } catch (ExecutionException | InterruptedException e) { good = null; }
        first = null;
        if (good == null) throw new IOException("서버에 닿지 못했어요");
      }
      String g = by[0] = good;
      if (g != null) { Socket s = take(g); if (s != null) return s; }
      if (g != null) try { return open(g, pin, 3000, null); } catch (IOException e) { good = null; }
      g = seek(routes, pin, far, near.getAsBoolean(), 3000);
      if (g == null) throw new IOException("서버에 닿지 못했어요");
      by[0] = g;
      if (!g.startsWith("far:") && !routes.contains(g)) { routes.add(0, g); moved.accept(g); }
      good = g;
      return open(g, pin, 3000, null);
    }
    private void carry(Socket a) {
      live.add(a);
      Socket b = null;
      try {
        a.setTcpNoDelay(true);
        String[] by = new String[1]; b = up(by); live.add(b);
        Socket to = b;
        POOL.execute(() -> { if (by[0].startsWith("https://")) named(a, to, by[0]); else pump(a, to); shut(a, to); });
        pump(b, a);
      } catch (IOException ignored) {}
      shut(a, b);
    }
    private static void pump(Socket from, Socket to) {
      byte[] f = new byte[16384];
      try { InputStream i = from.getInputStream(); OutputStream o = to.getOutputStream(); for (int n; (n = i.read(f)) >= 0; ) { o.write(f, 0, n); o.flush(); } } catch (IOException ignored) {}
    }
    /** 도메인으로 갈 때는 요청마다 받는 이름을 그 도메인으로 고쳐 적는다. 앞단 서버는 이름을 보고 어디로 보낼지 정한다 */
    private static void named(Socket from, Socket to, String origin) {
      try {
        InputStream i = new BufferedInputStream(from.getInputStream(), 16384); OutputStream o = to.getOutputStream(); byte[] f = new byte[16384];
        for (;;) {
          ByteArrayOutputStream h = new ByteArrayOutputStream(1024); int c, tail = 0;
          while (tail != 0x0d0a0d0a) { if ((c = i.read()) < 0 || h.size() > 1 << 16) return; h.write(c); tail = tail << 8 | c; }
          String[] l = h.toString("ISO-8859-1").split("\r\n"); StringBuilder t = new StringBuilder(l[0]).append("\r\n"); long body = 0; boolean raw = false;
          for (int k = 1; k < l.length; k++) {
            int at = l[k].indexOf(':'); String name = at < 0 ? "" : l[k].substring(0, at).toLowerCase(Locale.ROOT), v = l[k].substring(at + 1).trim();
            if (name.equals("host")) v = origin.substring(8);
            else if (name.equals("origin") || name.equals("referer")) v = v.replaceFirst("^http://127\\.0\\.0\\.1:\\d+", origin);
            else if (name.equals("content-length")) body = Long.parseLong(v);
            else if (name.equals("transfer-encoding") || name.equals("upgrade")) raw = true;
            t.append(l[k], 0, at + 1).append(' ').append(v).append("\r\n");
          }
          o.write(t.append("\r\n").toString().getBytes("ISO-8859-1"));
          for (int n; body > 0 && (n = i.read(f, 0, (int) Math.min(f.length, body))) > 0; body -= n) o.write(f, 0, n);
          o.flush();
          if (raw) for (int n; (n = i.read(f)) >= 0; ) { o.write(f, 0, n); o.flush(); }
        }
      } catch (IOException | RuntimeException ignored) {}
    }
    private void shut(Socket... s) { for (Socket x : s) if (x != null) { live.remove(x); try { x.close(); } catch (IOException ignored) {} } }
    /** 와이파이가 바뀌면 죽은 연결을 붙들지 않고 바로 다시 잇게 한다. */
    void reset() { good = null; first = null; List<Socket> old = drain(); old.addAll(live); POOL.execute(() -> { Far.reset(); for (Socket s : old) shut(s); }); } // 화면 담당 줄에서 닫으면 앱이 꺼진다
    /** 앱으로 돌아왔을 때: 죽은 연결을 버리고, 화면이 부탁하기 전에 길부터 찾아 둔다 */
    void wake() { reset(); FutureTask<String> f = new FutureTask<>(() -> seek(routes, pin, far, near.getAsBoolean(), 3000)); first = f; POOL.execute(f); }
    void close() { try { door.close(); } catch (IOException ignored) {} reset(); }
  }
}
