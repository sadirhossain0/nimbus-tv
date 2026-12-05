package app.nimbus.cloud;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.BindException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;

/**
 * The phone remote's little web server, while it's switched on in Nimbus TV's Settings. A phone on
 * the same network opens http://<this TV>:<port>/<code> (from the QR code) and steers the app.
 *
 * Only three things exist, and only under the pairing code; anything else is "not found":
 *   GET  /<code>         the remote page
 *   GET  /<code>/events  what's on screen, as server-sent events
 *   POST /<code>/cmd     a command (JSON, at most 4 KB), handed to the app, which checks it
 *
 * Plain java.net, no Android classes, so it runs (and is tested) on any Java.
 */
public final class RemoteServer {
    /** The app side: the page to serve, and where commands and the number of phones go. */
    public interface Host {
        byte[] page() throws IOException;

        void command(String json);

        void clients(int count);
    }

    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final Charset LATIN1 = Charset.forName("ISO-8859-1");
    private static final String HEAD = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n";
    private static final int MAX_STREAMS = 8;

    private final Host host;
    private final String base;
    private final ServerSocket server;
    private final Set<Socket> streams = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());
    private final Set<Socket> open = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());
    private final Semaphore slots = new Semaphore(32);
    private volatile String state = "{}";
    private volatile boolean running = true;

    public RemoteServer(Host host, String token, int port) throws IOException {
        if (token == null || !token.matches("[A-Za-z0-9_-]{16,64}")) throw new IOException("Not a valid pairing code.");
        this.host = host;
        this.base = "/" + token;
        ServerSocket s = new ServerSocket();
        s.setReuseAddress(true);
        try {
            s.bind(new InetSocketAddress(port));
        } catch (BindException e) {
            s.close(); // the usual port is taken: any free one
            s = new ServerSocket();
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(0));
        }
        server = s;
        Thread accept = new Thread(new Runnable() {
            public void run() {
                acceptLoop();
            }
        }, "nimbus-remote");
        accept.setDaemon(true);
        accept.start();
        Thread ping = new Thread(new Runnable() {
            public void run() {
                while (running) {
                    try {
                        Thread.sleep(15000);
                    } catch (InterruptedException e) {
                        return;
                    }
                    broadcast(": ping\n\n");
                }
            }
        }, "nimbus-remote-ping");
        ping.setDaemon(true);
        ping.start();
    }

    public int port() {
        return server.getLocalPort();
    }

    /** What's on screen now (JSON on one line): sent to every phone, and to each one that connects. */
    public void push(String json) {
        if (json == null || json.length() > 16384 || json.indexOf('\n') >= 0 || json.indexOf('\r') >= 0) return;
        state = json;
        broadcast("data: " + json + "\n\n");
    }

    public void stop() {
        running = false;
        try {
            server.close();
        } catch (IOException ignored) {
        }
        for (Socket s : open) closeQuietly(s);
        open.clear();
        streams.clear();
    }

    /** This device's addresses on the local network (IPv4, not loopback). */
    public static List<String> lanAddresses() {
        List<String> out = new ArrayList<String>();
        try {
            Enumeration<NetworkInterface> all = NetworkInterface.getNetworkInterfaces();
            while (all != null && all.hasMoreElements()) {
                NetworkInterface ni = all.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress()) out.add(a.getHostAddress());
                }
            }
        } catch (IOException ignored) {
        }
        return out;
    }

    // ---- connections ----------------------------------------------------------------------

    private void acceptLoop() {
        while (running) {
            final Socket sock;
            try {
                sock = server.accept();
            } catch (IOException e) {
                if (!running) return;
                continue;
            }
            if (!slots.tryAcquire()) {
                closeQuietly(sock);
                continue;
            }
            open.add(sock);
            Thread t = new Thread(new Runnable() {
                public void run() {
                    try {
                        handle(sock);
                    } finally {
                        open.remove(sock);
                        closeQuietly(sock);
                        slots.release();
                    }
                }
            }, "nimbus-remote-conn");
            t.setDaemon(true);
            t.start();
        }
    }

    private void handle(Socket sock) {
        try {
            sock.setSoTimeout(10000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();
            String request = readLine(in);
            if (request == null) return;
            String[] parts = request.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String path = parts[1];
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);
            int length = 0;
            for (int i = 0; i < 100; i++) {
                String h = readLine(in);
                if (h == null || h.isEmpty()) break;
                int c = h.indexOf(':');
                if (c > 0 && h.substring(0, c).trim().equalsIgnoreCase("content-length")) {
                    try {
                        length = Integer.parseInt(h.substring(c + 1).trim());
                    } catch (NumberFormatException e) {
                        length = -1;
                    }
                }
            }
            if (method.equals("GET") && (path.equals(base) || path.equals(base + "/"))) {
                respond(out, "200 OK", "text/html; charset=utf-8", host.page());
            } else if (method.equals("GET") && path.equals(base + "/events")) {
                stream(sock, in, out);
            } else if (method.equals("POST") && path.equals(base + "/cmd")) {
                if (length < 0 || length > 4096) {
                    respond(out, "413 Payload Too Large", null, null);
                    return;
                }
                byte[] body = readFully(in, length);
                respond(out, "204 No Content", null, null);
                if (running) host.command(new String(body, UTF8));
            } else {
                respond(out, "404 Not Found", null, null);
            }
        } catch (IOException ignored) {
            // the phone went away
        }
    }

    /** Keeps the connection open and sends what's on screen until the phone closes it. */
    private void stream(Socket sock, InputStream in, OutputStream out) throws IOException {
        if (streams.size() >= MAX_STREAMS) {
            respond(out, "503 Service Unavailable", null, null);
            return;
        }
        synchronized (sock) {
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n" + HEAD + "Connection: close\r\n\r\n").getBytes(LATIN1));
            out.write(("data: " + state + "\n\n").getBytes(UTF8));
            out.flush();
        }
        sock.setSoTimeout(0);
        streams.add(sock);
        host.clients(streams.size());
        try {
            while (in.read() != -1) {
                // nothing comes from the phone on this connection; -1 when it closes
            }
        } catch (IOException ignored) {
        } finally {
            streams.remove(sock);
            if (running) host.clients(streams.size());
        }
    }

    private void broadcast(String event) {
        byte[] bytes = event.getBytes(UTF8);
        for (Socket s : streams) {
            try {
                synchronized (s) {
                    OutputStream out = s.getOutputStream();
                    out.write(bytes);
                    out.flush();
                }
            } catch (IOException e) {
                streams.remove(s);
                closeQuietly(s);
            }
        }
    }

    private static void respond(OutputStream out, String status, String type, byte[] body) throws IOException {
        StringBuilder h = new StringBuilder("HTTP/1.1 ").append(status).append("\r\n").append(HEAD);
        if (type != null) h.append("Content-Type: ").append(type).append("\r\n");
        h.append("Content-Length: ").append(body == null ? 0 : body.length).append("\r\nConnection: close\r\n\r\n");
        out.write(h.toString().getBytes(LATIN1));
        if (body != null) out.write(body);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (b.size() > 8192) throw new IOException("line too long");
            b.write(c);
        }
        if (c == -1 && b.size() == 0) return null;
        String s = new String(b.toByteArray(), LATIN1);
        return s.endsWith("\r") ? s.substring(0, s.length() - 1) : s;
    }

    private static byte[] readFully(InputStream in, int length) throws IOException {
        byte[] buf = new byte[length];
        int off = 0;
        while (off < length) {
            int n = in.read(buf, off, length - off);
            if (n < 0) throw new IOException("cut off");
            off += n;
        }
        return buf;
    }

    private static void closeQuietly(Socket s) {
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }
}
