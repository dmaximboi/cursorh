import {chacha20poly1305} from '@noble/ciphers/chacha';
import {x25519} from '@noble/curves/ed25519';
import {hkdf} from '@noble/hashes/hkdf';
import {sha256} from '@noble/hashes/sha2';
import {bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes} from '@noble/hashes/utils';

function nonce(n: number) {
  const b = new Uint8Array(12);
  new DataView(b.buffer).setUint32(8, n);
  return b;
}

/**
 * A WebSocket that encrypts everything after a key exchange with the PC.
 * Mirrors the parts of WebSocket the app uses; "open" fires once it is secure.
 * The matching PC side is desktop-engine/src/secure.rs.
 */
type SocketEvents = {open: Event; error: Event; message: MessageEvent<string>; close: CloseEvent};

export class SecureSocket extends EventTarget {
  readyState: number = WebSocket.CONNECTING;
  /** Six digits that the PC shows too. */
  code = '';
  /** The PC's long-term public key, to remember and compare next time. */
  serverKey = '';

  private ws: WebSocket;
  private sealKey = new Uint8Array(32);
  private openKey = new Uint8Array(32);
  private sent = 0;
  private received = 0;

  declare addEventListener: <K extends keyof SocketEvents>(type: K, listener: (ev: SocketEvents[K]) => void) => void;

  constructor(url: string, private expectedKey?: string) {
    super();
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    const secret = x25519.utils.randomPrivateKey();
    const mine = x25519.getPublicKey(secret);
    const nonceP = randomBytes(32);
    let hello: {s: string; e: string; c: string} | null = null;

    ws.onopen = () => ws.send(JSON.stringify({type: 'hello', e: bytesToHex(mine)}));
    ws.onerror = () => this.dispatchEvent(new Event('error'));
    ws.onclose = (ev) => {
      this.readyState = WebSocket.CLOSED;
      this.dispatchEvent(new CloseEvent('close', {code: ev.code, reason: ev.reason || this.failure}));
    };
    ws.onmessage = (ev) => {
      try {
        if (this.readyState === WebSocket.OPEN) {
          const data = chacha20poly1305(this.openKey, nonce(this.received++)).decrypt(new Uint8Array(ev.data));
          this.dispatchEvent(new MessageEvent('message', {data: new TextDecoder().decode(data)}));
          return;
        }
        const msg = JSON.parse(String(ev.data));
        if (!hello && msg.type === 'hello') {
          if (this.expectedKey && msg.s !== this.expectedKey) {
            this.fail("This PC's security key does not match. Remove it and pair again.");
            return;
          }
          hello = msg;
          ws.send(JSON.stringify({type: 'nonce', n: bytesToHex(nonceP)}));
          return;
        }
        if (!hello || msg.type !== 'nonce') throw new Error('Unexpected message');
        const serverLong = hexToBytes(hello.s);
        const serverOnce = hexToBytes(hello.e);
        const nonceS = hexToBytes(msg.n);
        const commit = sha256(concatBytes(utf8ToBytes('commit'), nonceS, serverLong, serverOnce, mine));
        if (bytesToHex(commit) !== hello.c) throw new Error('Commitment mismatch');
        const transcript = sha256(concatBytes(mine, serverLong, serverOnce, nonceP, nonceS));
        const shared = concatBytes(x25519.getSharedSecret(secret, serverOnce), x25519.getSharedSecret(secret, serverLong));
        const keys = hkdf(sha256, shared, transcript, 'cursorh1', 64);
        this.sealKey = keys.slice(0, 32);
        this.openKey = keys.slice(32);
        const check = sha256(concatBytes(utf8ToBytes('code'), transcript));
        this.code = String(new DataView(check.buffer, check.byteOffset).getUint32(0) % 1_000_000).padStart(6, '0');
        this.serverKey = hello.s;
        this.readyState = WebSocket.OPEN;
        this.dispatchEvent(new Event('open'));
      } catch {
        this.fail('Secure connection failed. Update CURSORH on both the PC and the phone.');
      }
    };
  }

  private failure = '';

  private fail(reason: string) {
    this.failure = reason;
    this.ws.close();
  }

  send(text: string) {
    if (this.readyState !== WebSocket.OPEN) return;
    this.ws.send(chacha20poly1305(this.sealKey, nonce(this.sent++)).encrypt(utf8ToBytes(text)) as Uint8Array<ArrayBuffer>);
  }

  close(code?: number, reason?: string) {
    this.readyState = WebSocket.CLOSING;
    this.ws.close(code, reason);
  }
}
