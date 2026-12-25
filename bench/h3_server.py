"""HTTP/3 server for download_test.mjs that limits each connection. Needs "pip install aioquic".
Usage: python h3_server.py cert.pem key.pem file port bytes_per_second   Prints a line with the number of connections and requests for each request."""
import asyncio, re, sys, time
from aioquic.asyncio import QuicConnectionProtocol, serve
from aioquic.h3.connection import H3_ALPN, H3Connection
from aioquic.h3.events import HeadersReceived
from aioquic.quic.configuration import QuicConfiguration
from aioquic.quic.events import ConnectionTerminated, StreamReset, StopSendingReceived

cert, key, path, port, rate = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), float(sys.argv[5])
data = open(path, 'rb').read()
connections = requests = 0


class Server(QuicConnectionProtocol):
    http, tasks, due = None, None, 0.0

    def quic_event_received(self, event):
        global connections, requests
        if self.http is None:
            self.http, self.tasks = H3Connection(self._quic), {}
        if isinstance(event, (StreamReset, StopSendingReceived)) and event.stream_id in self.tasks:
            self.tasks.pop(event.stream_id).cancel()
        if isinstance(event, ConnectionTerminated):
            for task in self.tasks.values():
                task.cancel()
        for e in self.http.handle_event(event):
            if isinstance(e, HeadersReceived):
                if not getattr(self, 'counted', False):
                    self.counted, connections = True, connections + 1
                requests += 1
                print(f'connections {connections} requests {requests}', flush=True)
                self.tasks[e.stream_id] = asyncio.ensure_future(self.answer(e.stream_id, dict(e.headers)))

    async def answer(self, stream, headers):
        if b'file' not in headers[b':path']:
            self.http.send_headers(stream, [(b':status', b'404')], end_stream=True)
            return self.transmit()
        m = re.match(rb'bytes=(\d+)-(\d*)', headers.get(b'range', b''))
        start, end = (int(m[1]), int(m[2]) if m[2] else len(data) - 1) if m else (0, len(data) - 1)
        head = [(b':status', b'206' if m else b'200'), (b'content-type', b'application/octet-stream'), (b'content-disposition', b'attachment; filename="file.bin"'),
                (b'content-length', b'%d' % (end - start + 1)), (b'etag', b'"v1"'), (b'last-modified', b'Tue, 01 Dec 2026 00:00:00 GMT'), (b'accept-ranges', b'bytes')]
        if m:
            head.append((b'content-range', b'bytes %d-%d/%d' % (start, end, len(data))))
        self.http.send_headers(stream, head)
        while start <= end:
            part = data[start:min(start + 32768, end + 1)]
            self.due = max(self.due, time.perf_counter() - 0.05) + len(part) / rate  # shared by all requests of this connection
            start += len(part)
            self.http.send_data(stream, part, end_stream=start > end)
            self.transmit()
            await asyncio.sleep(max(0, self.due - time.perf_counter()))


async def main():
    config = QuicConfiguration(alpn_protocols=H3_ALPN, is_client=False, max_datagram_frame_size=65536)
    config.load_cert_chain(cert, key)
    for host in '127.0.0.1', '::1':
        await serve(host, port, configuration=config, create_protocol=Server)
    print('ready', flush=True)
    await asyncio.Future()

loop = asyncio.new_event_loop()
if sys.platform == 'win32':  # its usual clock moves in steps of 16 ms, so the limit would never be reached
    import ctypes
    ctypes.windll.winmm.timeBeginPeriod(1)
    loop.time, loop._clock_resolution = time.perf_counter, 1e-6
loop.run_until_complete(main())
