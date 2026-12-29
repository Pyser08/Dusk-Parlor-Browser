package app.dusk.parlor;

import android.os.SystemClock;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.*;
import javax.net.ssl.*;
import android.util.Base64;
import org.json.*;

/**
 * 집 밖에서 들어가는 길. 중계(relay/relay.mjs)에 웹소켓 하나를 맺고 그 위에 여러 줄을 함께 싣는다.
 * 줄마다 서버와 지문을 확인한 암호화 연결을 따로 맺으므로(Net.open) 중계는 내용을 볼 수 없다.
 */
final class Far {
  private static final int WINDOW = 1 << 18, PIECE = 1 << 14, OPEN = 1, DATA = 2, END = 3, CREDIT = 4;
  private static final Map<String, Far> ALL = new HashMap<>();

  static class Asleep extends IOException { Asleep() { super("서버가 중계에 나와 있지 않아요"); } }

  /** 중계를 거쳐 서버까지 가는 줄 하나. 쓰던 연결이 살아 있으면 함께 쓴다. */
  static Socket dial(String url, String room, int ms) throws IOException {
    Far f; String k = url + " " + room;
    synchronized (ALL) { f = ALL.get(k); if (f == null || !f.alive()) { if (f != null) f.close(); ALL.put(k, f = new Far(url, room)); } }
    try { f.join(ms); return f.line(); } catch (IOException e) { drop(url, room, f); throw e; }
  }
  /** 답이 없던 연결은 버리고 다음에 새로 맺는다. */
  static void drop(String url, String room, Far only) { synchronized (ALL) { String k = url + " " + room; Far f = ALL.get(k); if (f != null && (only == null || only == f)) { ALL.remove(k); f.close(); } } }
  static void reset() { synchronized (ALL) { for (Far f : ALL.values()) f.close(); ALL.clear(); } }

  private final String url, room; private Socket sock; private OutputStream out; private volatile boolean dead; private volatile long seen, idle;
  private final Map<Integer, Line> lines = new ConcurrentHashMap<>(); private int next = 1; private final Random dice = new Random();
  private Far(String url, String room) { this.url = url; this.room = room; }
  private boolean alive() { return !dead && (sock == null || SystemClock.elapsedRealtime() - seen < 25000); }

  private synchronized void join(int ms) throws IOException {
    if (dead) throw new IOException("끊겼어요");
    if (sock != null) return;
    URI u = URI.create(url.replaceFirst("^ws", "http")); boolean safe = "https".equals(u.getScheme());
    int port = u.getPort() > 0 ? u.getPort() : safe ? 443 : 80;
    Socket s = new Socket();
    try {
      s.setTcpNoDelay(true); s.connect(new InetSocketAddress(u.getHost(), port), ms); s.setSoTimeout(ms);
      if (safe) {
        SSLSocket t = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, u.getHost(), port, true);
        SSLParameters p = t.getSSLParameters(); p.setEndpointIdentificationAlgorithm("HTTPS"); t.setSSLParameters(p); t.startHandshake(); s = t;
      }
      byte[] key = new byte[16]; new SecureRandom().nextBytes(key);
      OutputStream o = new BufferedOutputStream(s.getOutputStream(), PIECE + 64);
      o.write(("GET " + (u.getPath() == null ? "" : u.getPath()) + "/v1/go/" + room + " HTTP/1.1\r\nHost: " + u.getHost() + (u.getPort() > 0 ? ":" + port : "") + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " + Base64.encodeToString(key, Base64.NO_WRAP) + "\r\n\r\n").getBytes("UTF-8")); o.flush();
      DataInputStream in = new DataInputStream(new BufferedInputStream(s.getInputStream(), 1 << 16));
      StringBuilder head = new StringBuilder();
      while (head.indexOf("\r\n\r\n") < 0) { int c = in.read(); if (c < 0 || head.length() > 8192) throw new IOException("중계의 답이 끊겼어요"); head.append((char) c); }
      if (head.indexOf(" 101 ") != 8) { if (head.indexOf(" 404 ") == 8) throw new Asleep(); throw new IOException("중계의 답 " + head.substring(9, 12)); }
      s.setSoTimeout(50000); // 중계는 15초마다 살아 있는지 묻는다
      out = o; seen = idle = SystemClock.elapsedRealtime(); sock = s;
      Net.POOL.execute(() -> listen(in));
    } catch (IOException e) { dead = true; try { s.close(); } catch (IOException ignored) {} throw e; } catch (RuntimeException e) { dead = true; throw new IOException(e); }
  }
  private void close() { dead = true; Socket s = sock; if (s != null) Net.POOL.execute(() -> { try { s.close(); } catch (IOException ignored) {} }); for (Line l : lines.values()) l.shut(false); }

  private void frame(int op, int type, int id, byte[] b, int at, int n) throws IOException {
    boolean mux = op == 2; int len = n + (mux ? 5 : 0);
    ByteBuffer h = ByteBuffer.allocate(20); h.put((byte) (0x80 | op));
    if (len < 126) h.put((byte) (0x80 | len)); else if (len < 65536) h.put((byte) (0x80 | 126)).putShort((short) len); else h.put((byte) (0x80 | 127)).putLong(len);
    synchronized (this) {
      if (out == null) throw new IOException();
      byte[] m = new byte[4]; dice.nextBytes(m); h.put(m);
      int k = 0;
      if (mux) for (int v : new int[] {type, id >> 24, id >> 16, id >> 8, id}) h.put((byte) (v ^ m[k++ & 3]));
      byte[] x = new byte[n]; for (int i = 0; i < n; i++) x[i] = (byte) (b[at + i] ^ m[k++ & 3]);
      out.write(h.array(), 0, h.position()); out.write(x); out.flush();
    }
  }
  private void send(int type, int id, byte[] b, int at, int n) { try { frame(2, type, id, b, at, n); } catch (IOException e) { close(); } }

  private void listen(DataInputStream in) {
    try {
      while (!dead) {
        int op = in.readUnsignedByte() & 15; long n = in.readUnsignedByte() & 127;
        if (n == 126) n = in.readUnsignedShort(); else if (n == 127) n = in.readLong();
        if (n > 1 << 20) throw new IOException();
        byte[] b = new byte[(int) n]; in.readFully(b); seen = SystemClock.elapsedRealtime();
        if (op == 8) break;
        if (op == 9) { frame(10, 0, 0, b, 0, b.length); if (!lines.isEmpty()) idle = seen; else if (seen - idle > 120000) break; continue; }
        if (op != 2 || b.length < 5) continue;
        Line l = lines.get(ByteBuffer.wrap(b, 1, 4).getInt()); if (l == null) continue;
        if (b[0] == DATA) l.in.add(b); else if (b[0] == END) l.in.add(new byte[0]); else if (b[0] == CREDIT && b.length >= 9) l.more(ByteBuffer.wrap(b, 5, 4).getInt());
      }
    } catch (IOException ignored) {}
    close();
  }

  private Socket line() throws IOException {
    // 폰 안에서 서로 이어진 소켓 한 쌍. 한쪽은 암호화 연결이 쓰고, 다른 쪽을 중계로 나른다
    InetAddress me = InetAddress.getByName("127.0.0.1"); Socket a = new Socket(), b = null;
    try (ServerSocket d = new ServerSocket(0, 4, me)) {
      d.setSoTimeout(2000); a.connect(d.getLocalSocketAddress(), 2000);
      for (int i = 0; i < 4 && b == null; i++) { Socket x = d.accept(); if (x.getPort() == a.getLocalPort()) b = x; else x.close(); } // 다른 앱이 끼어들면 버린다
    } finally { if (b == null) a.close(); }
    if (b == null) throw new IOException("줄을 만들지 못했어요");
    a.setTcpNoDelay(true); b.setTcpNoDelay(true);
    Line l; synchronized (this) { l = new Line(next++, b); lines.put(l.id, l); }
    if (dead) { l.shut(false); a.close(); throw new IOException("끊겼어요"); }
    send(OPEN, l.id, null, 0, 0);
    Net.POOL.execute(l::up); Net.POOL.execute(l::down);
    return a;
  }

  private final class Line {
    final int id; final Socket s; final LinkedBlockingQueue<byte[]> in = new LinkedBlockingQueue<>(); private int room = WINDOW; private boolean over;
    Line(int id, Socket s) { this.id = id; this.s = s; }
    synchronized void more(int n) { room += n; notifyAll(); }
    synchronized int take(int want) { while (room <= 0 && !over) try { wait(); } catch (InterruptedException e) { return 0; } if (over) return 0; int n = Math.min(want, room); room -= n; return n; }
    void up() {
      byte[] f = new byte[PIECE];
      try { InputStream i = s.getInputStream(); for (int n; (n = i.read(f)) >= 0; ) for (int at = 0; at < n; ) { int k = take(n - at); if (k == 0) return; send(DATA, id, f, at, k); at += k; } } catch (IOException ignored) {}
      shut(true);
    }
    void down() {
      try {
        OutputStream o = s.getOutputStream(); int ate = 0;
        for (byte[] b; (b = in.take()).length > 0; ) { o.write(b, 5, b.length - 5); ate += b.length - 5; if (ate >= WINDOW / 4) { send(CREDIT, id, ByteBuffer.allocate(4).putInt(ate).array(), 0, 4); ate = 0; } }
      } catch (IOException ignored) { shut(true); return; } catch (InterruptedException e) { return; }
      shut(false);
    }
    void shut(boolean tell) {
      synchronized (this) { if (over) return; over = true; notifyAll(); }
      lines.remove(id); in.add(new byte[0]); idle = SystemClock.elapsedRealtime();
      try { s.close(); } catch (IOException ignored) {}
      if (tell && !dead) Net.POOL.execute(() -> send(END, id, null, 0, 0));
    }
  }

  /** 8자리 코드만으로 서버를 찾는다. 답은 코드로 잠겨 있어 중계가 다른 서버로 바꿔치기할 수 없다. 없으면 null */
  static JSONObject find(String url, String code) throws IOException {
    try {
      byte[] k = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(code.toCharArray(), "dusk-parlor code 1".getBytes("UTF-8"), 200000, 256)).getEncoded();
      String id = Base64.encodeToString(Arrays.copyOf(hash("id", k), 16), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
      byte[] body = get(url, "/v1/code/" + id); if (body == null) return null;
      byte[] box = Base64.decode(new JSONObject(new String(body, "UTF-8")).getString("box"), Base64.URL_SAFE);
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(hash("key", k), "AES"), new GCMParameterSpec(128, box, 0, 12));
      return new JSONObject(new String(c.doFinal(box, 12, box.length - 12), "UTF-8"));
    } catch (GeneralSecurityException | JSONException | IllegalArgumentException e) { throw new IOException(e); }
  }
  private static byte[] hash(String t, byte[] k) throws GeneralSecurityException { MessageDigest d = MessageDigest.getInstance("SHA-256"); d.update(t.getBytes()); return d.digest(k); }
  /** 중계에 짧게 묻는다. 웹 화면용 규칙(http 막기)과 상관없이 시험용 중계에도 닿게 직접 쓴다. */
  private static byte[] get(String url, String path) throws IOException {
    URI u = URI.create(url.replaceFirst("^ws", "http")); boolean safe = "https".equals(u.getScheme()); int port = u.getPort() > 0 ? u.getPort() : safe ? 443 : 80;
    Socket s = new Socket();
    try {
      s.connect(new InetSocketAddress(u.getHost(), port), 5000); s.setSoTimeout(8000);
      if (safe) { SSLSocket t = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, u.getHost(), port, true); SSLParameters p = t.getSSLParameters(); p.setEndpointIdentificationAlgorithm("HTTPS"); t.setSSLParameters(p); t.startHandshake(); s = t; }
      s.getOutputStream().write(("GET " + (u.getPath() == null ? "" : u.getPath()) + path + " HTTP/1.0\r\nHost: " + u.getHost() + (u.getPort() > 0 ? ":" + port : "") + "\r\n\r\n").getBytes("UTF-8"));
      ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] f = new byte[4096]; InputStream i = s.getInputStream();
      for (int n; b.size() < 65536 && (n = i.read(f)) > 0; ) b.write(f, 0, n);
      String t = b.toString("ISO-8859-1"); int at = t.indexOf("\r\n\r\n"); if (at < 12) throw new IOException("중계의 답이 끊겼어요");
      int status = Integer.parseInt(t.substring(9, 12)); if (status == 404) return null; if (status != 200) throw new Net.Refused(status);
      return Arrays.copyOfRange(b.toByteArray(), at + 4, b.size());
    } finally { s.close(); }
  }
}
