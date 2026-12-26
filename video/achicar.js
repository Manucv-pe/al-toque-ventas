// Deja un video corto, sin sonido y liviano, para la página de los clientes. Lo hace el navegador con lo que ya trae
// el equipo (WebCodecs): no se manda a ningún otro lado. La app lo carga solo cuando alguien elige un video.
// Usa Mediabunny (MPL-2.0, https://mediabunny.dev), sin cambios.
import { ALL_FORMATS, BlobSource, BufferTarget, CanvasSink, Conversion, Input, Mp4OutputFormat, Output, canEncodeVideo } from './mediabunny.js';

const par = (x) => Math.max(2, Math.round(x / 2) * 2);

/** Que la foto del comienzo no sea un cuadro negro: muchos videos empiezan así. */
async function cartelDe(pista, desde, medida) {
  const sumidero = new CanvasSink(pista, { ...medida, fit: 'fill' });
  let mejor = null;
  for (const t of [0, 0.4, 1, 2]) {
    const x = await sumidero.getCanvas(desde + t);
    if (!x) continue;
    const chico = new OffscreenCanvas(16, 16), c = chico.getContext('2d');
    c.drawImage(x.canvas, 0, 0, 16, 16);
    const p = c.getImageData(0, 0, 16, 16).data;
    let luz = 0;
    for (let i = 0; i < p.length; i += 4) luz += p[i] + p[i + 1] + p[i + 2];
    const hoja = new OffscreenCanvas(medida.width, medida.height);
    hoja.getContext('2d').drawImage(x.canvas, 0, 0);
    mejor ??= hoja;
    if (luz / (256 * 3) > 14) { mejor = hoja; break; }
  }
  if (!mejor) throw new Error('sin imagen');
  return mejor.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}

/**
 * `origen`: la dirección del archivo elegido (`blob:`). `segundos`: cuánto dura como mucho. `tope`: cuánto puede
 * pesar. Da el video y la foto de su comienzo, en bytes. Falla con `formato` si el equipo no lo puede abrir o crear.
 */
export async function achicar(origen, segundos, tope, avance) {
  const archivo = await (await fetch(origen)).blob();
  const input = new Input({ source: new BlobSource(archivo), formats: ALL_FORMATS });
  const pista = await input.getPrimaryVideoTrack();
  if (!pista || !(await pista.canDecode())) throw new Error('formato');
  const desde = await pista.getFirstTimestamp(), dura = Math.min(segundos, (await pista.computeDuration()) - desde);
  if (!(dura > 0.3)) throw new Error('formato');
  const w = pista.displayWidth, h = pista.displayHeight, escala = Math.min(1, 1280 / Math.max(w, h), 720 / Math.min(w, h));
  const medida = { width: par(w * escala), height: par(h * escala) };
  const cartel = await cartelDe(pista, desde, medida);
  // Lo que cabe en el peso, sin pasarse de lo que se nota.
  let bitrate = Math.round(Math.min(2_400_000, (tope * 0.88 * 8) / dura, medida.width * medida.height * 3.2));
  const crea = await canEncodeVideo('avc', { ...medida, bitrate });
  for (let vez = 0; vez < 3; vez++) {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const paso = await Conversion.init({ input, output, trim: { start: desde, end: desde + dura }, audio: { discard: true },
      video: (x) => (x.id !== pista.id ? { discard: true } : crea ? { ...medida, fit: 'fill', codec: 'avc', bitrate, frameRate: 30, forceTranscode: true, alpha: 'discard' } : {}) });
    // Un equipo que no sabe crear video: solo pasa si el original ya sirve.
    if (!paso.isValid || (!crea && pista.codec !== 'avc')) throw new Error('formato');
    paso.onProgress = (x) => avance(Math.min(0.99, x));
    await paso.execute();
    const datos = new Uint8Array(output.target.buffer);
    if (datos.length <= tope) return { datos, cartel: new Uint8Array(await cartel.arrayBuffer()) };
    if (!crea) break;
    bitrate = Math.round(bitrate * 0.65);
  }
  throw new Error('pesado');
}
