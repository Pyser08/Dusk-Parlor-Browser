package app.dusk.parlor;

import android.util.Base64;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.*;
import java.util.*;
import java.util.concurrent.*;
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
    int k = route.lastIndexOf(':');
    Socket raw = new Socket();
    try { raw.setTcpNoDelay(true); raw.connect(new InetSocketAddress(route.substring(0, k), Integer.parseInt(route.substring(k + 1))), ms); } catch (IOException e) { raw.close(); throw e; }
    return secure(raw, pin, seen);
  }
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

  private static JSONObject answer(Socket s) throws IOException, JSONException {
    InputStream in = new BufferedInputStream(s.getInputStream());
    StringBuilder head = new StringBuilder();
    while (head.indexOf("\r\n\r\n") < 0) { int c = in.read(); if (c < 0 || head.length() > 16384) throw new IOException("답이 끊겼어요"); head.append((char) c); }
    int status = Integer.parseInt(head.substring(9, 12));
    if (status != 200) throw new Refused(status);
    return read(in);
  }
  /** 연결된 서버가 지금 쓰는 주소들(집 안, 도메인, 중계)을 물어본다. 다음에 바로 쓰려고 적어 둔다 */
  static JSONObject where(String route, String pin, String key) throws IOException, JSONException {
    try (Socket s = open(route, pin, 5000, null)) {
      s.setSoTimeout(8000);
      s.getOutputStream().write(("GET /__parlor/where HTTP/1.0\r\nHost: dusk-parlor\r\nCookie: parlor_session=" + key + "\r\n\r\n").getBytes("UTF-8"));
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
   * 이 서버에 닿는 길을 찾는다. 아는 주소를 한꺼번에 두드리고, 컴퓨터의 주소가 바뀌었을 수 있으니 와이파이에서 같은 서버도 함께 찾는다.
   * far(중계)를 주면 그 길도 같이 잇기 시작하되, 집 안 길이 더 빠르므로 잠깐 양보한다. near가 거짓(모바일 데이터)이면 집 안 길은 찾지 않는다.
   */
  static String seek(List<String> routes, String pin, String far, boolean near, int ms) {
    ExecutorCompletionService<String> c = new ExecutorCompletionService<>(POOL); int n = 0; long from = System.nanoTime();
    if (near) {
      for (String r : routes) { c.submit(() -> { open(r, pin, ms, null).close(); return r; }); n++; }
      c.submit(() -> { List<JSONObject> l = find(ms, pin); if (l.isEmpty()) throw new IOException(); String r = l.get(0).getString("route"); open(r, pin, ms, null).close(); return r; }); n++;
    }
    if (far != null && !far.isEmpty()) {
      c.submit(() -> { String r = "far:" + far; open(r, pin, 6000, null).close(); long left = near ? 500 - (System.nanoTime() - from) / 1000000 : 0; if (left > 0) Thread.sleep(left); return r; }); n++;
    }
    long end = System.currentTimeMillis() + (far == null || far.isEmpty() ? ms + 1500 : 13000);
    for (int i = 0; i < n; i++) try {
      Future<String> f = c.poll(Math.max(1, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
      if (f == null) return null;
      return f.get();
    } catch (ExecutionException ignored) {} catch (InterruptedException e) { return null; }
    return null;
  }

  /** 폰 안의 통로. 웹 화면은 127.0.0.1만 보고, 여기서 서버까지 암호화해 나른다. 서버 주소가 바뀌어도 웹 화면은 모른다. */
  static final class Tunnel {
    final ServerSocket door; final String pin, far; final List<String> routes; final java.util.function.Consumer<String> moved; final java.util.function.BooleanSupplier near;
    private final Set<Socket> live = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile String good;

    /** moved: 전과 다른 주소로 이어졌을 때 알려 준다(다음에 바로 쓰게 적어 둔다) */
    Tunnel(int port, String pin, List<String> routes, String far, java.util.function.BooleanSupplier near, String good, java.util.function.Consumer<String> moved) throws IOException {
      this.pin = pin; this.far = far; this.near = near; this.routes = new CopyOnWriteArrayList<>(routes); this.good = good; this.moved = moved;
      ServerSocket d; InetAddress me = InetAddress.getByName("127.0.0.1");
      try { d = new ServerSocket(port, 50, me); } catch (IOException e) { d = new ServerSocket(0, 50, me); }
      door = d;
      POOL.execute(() -> { while (!door.isClosed()) try { Socket s = door.accept(); POOL.execute(() -> carry(s)); } catch (IOException e) { return; } });
    }
    private Socket up() throws IOException {
      String g = good;
      if (g != null) try { return open(g, pin, 3000, null); } catch (IOException e) { good = null; }
      g = seek(routes, pin, far, near.getAsBoolean(), 3000);
      if (g == null) throw new IOException("서버에 닿지 못했어요");
      if (!g.startsWith("far:") && !routes.contains(g)) { routes.add(0, g); moved.accept(g); }
      good = g;
      return open(g, pin, 3000, null);
    }
    private void carry(Socket a) {
      live.add(a);
      Socket b = null;
      try {
        a.setTcpNoDelay(true);
        b = up(); live.add(b);
        Socket to = b;
        POOL.execute(() -> { pump(a, to); shut(a, to); });
        pump(b, a);
      } catch (IOException ignored) {}
      shut(a, b);
    }
    private static void pump(Socket from, Socket to) {
      byte[] f = new byte[16384];
      try { InputStream i = from.getInputStream(); OutputStream o = to.getOutputStream(); for (int n; (n = i.read(f)) >= 0; ) { o.write(f, 0, n); o.flush(); } } catch (IOException ignored) {}
    }
    private void shut(Socket... s) { for (Socket x : s) if (x != null) { live.remove(x); try { x.close(); } catch (IOException ignored) {} } }
    /** 와이파이가 바뀌면 죽은 연결을 붙들지 않고 바로 다시 잇게 한다. */
    void reset() { good = null; Socket[] old = live.toArray(new Socket[0]); POOL.execute(() -> { Far.reset(); for (Socket s : old) shut(s); }); } // 화면 담당 줄에서 닫으면 앱이 꺼진다
    void close() { try { door.close(); } catch (IOException ignored) {} reset(); }
  }
}
