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
    int k = route.lastIndexOf(':');
    Socket raw = new Socket();
    try {
      raw.setTcpNoDelay(true);
      raw.connect(new InetSocketAddress(route.substring(0, k), Integer.parseInt(route.substring(k + 1))), ms);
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
      o.write(("POST /__parlor/pair HTTP/1.0\r\nHost: " + base + "\r\nContent-Type: application/json\r\nContent-Length: " + body.length + "\r\n\r\n").getBytes("UTF-8"));
      o.write(body); o.flush();
      InputStream in = new BufferedInputStream(s.getInputStream());
      StringBuilder head = new StringBuilder();
      while (head.indexOf("\r\n\r\n") < 0) { int c = in.read(); if (c < 0 || head.length() > 16384) throw new IOException("답이 끊겼어요"); head.append((char) c); }
      int status = Integer.parseInt(head.substring(9, 12));
      if (status != 200) throw new Refused(status);
      JSONObject j = read(in);
      j.put("pin", seen[0]); // 방금 실제로 본 지문을 믿고 다음부터 이것만 받는다
      return j;
    }
  }

  /** 같은 와이파이에 있는 서버를 찾는다. only를 주면 그 서버가 답하는 대로 끝낸다. */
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
          if (j.getString("id").equals(only)) return Collections.singletonList(j);
        } catch (JSONException ignored) {}
      }
    } catch (IOException ignored) {}
    return only == null ? new ArrayList<>(out.values()) : Collections.emptyList();
  }
  /** 이 서버에 닿는 주소를 찾는다. 아는 주소를 한꺼번에 두드리고, 컴퓨터의 주소가 바뀌었을 수 있으니 와이파이에서 같은 서버도 함께 찾는다. */
  static String seek(String id, List<String> routes, String pin, int ms) {
    ExecutorCompletionService<String> c = new ExecutorCompletionService<>(POOL);
    List<String> known = new ArrayList<>(routes);
    for (String r : known) c.submit(() -> { open(r, pin, ms, null).close(); return r; });
    c.submit(() -> { List<JSONObject> l = find(ms, id); if (l.isEmpty()) throw new IOException(); String r = l.get(0).getString("route"); open(r, pin, ms, null).close(); return r; });
    long end = System.currentTimeMillis() + ms + 1500;
    for (int i = 0; i <= known.size(); i++) try {
      Future<String> f = c.poll(Math.max(1, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
      if (f == null) return null;
      return f.get();
    } catch (ExecutionException ignored) {} catch (InterruptedException e) { return null; }
    return null;
  }

  /** 폰 안의 통로. 웹 화면은 127.0.0.1만 보고, 여기서 서버까지 암호화해 나른다. 서버 주소가 바뀌어도 웹 화면은 모른다. */
  static final class Tunnel {
    final ServerSocket door; final String id, pin; final List<String> routes; final java.util.function.Consumer<String> moved;
    private final Set<Socket> live = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile String good;

    /** moved: 전과 다른 주소로 이어졌을 때 알려 준다(다음에 바로 쓰게 적어 둔다) */
    Tunnel(int port, String id, String pin, List<String> routes, String good, java.util.function.Consumer<String> moved) throws IOException {
      this.id = id; this.pin = pin; this.routes = new CopyOnWriteArrayList<>(routes); this.good = good; this.moved = moved;
      ServerSocket d; InetAddress me = InetAddress.getByName("127.0.0.1");
      try { d = new ServerSocket(port, 50, me); } catch (IOException e) { d = new ServerSocket(0, 50, me); }
      door = d;
      POOL.execute(() -> { while (!door.isClosed()) try { Socket s = door.accept(); POOL.execute(() -> carry(s)); } catch (IOException e) { return; } });
    }
    private Socket up() throws IOException {
      String g = good;
      if (g != null) try { return open(g, pin, 3000, null); } catch (IOException e) { good = null; }
      g = seek(id, routes, pin, 3000);
      if (g == null) throw new IOException("서버에 닿지 못했어요");
      if (!routes.contains(g)) { routes.add(0, g); moved.accept(g); }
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
    void reset() { good = null; for (Socket s : live.toArray(new Socket[0])) shut(s); }
    void close() { try { door.close(); } catch (IOException ignored) {} reset(); }
  }
}
