import {PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream} from 'pdf-lib';
import {decodePdfStr} from './pdfPhase04Shared';

/* -------------------------------------------------------------------------- */
/* Embedded File Attachments (List, Add, Extract, Remove)                     */
/* -------------------------------------------------------------------------- */

export interface PdfAttachmentInfo {
  name: string;
  description?: string;
  mimeType?: string;
  size: number;
  data: Uint8Array;
}

function collectNameTreeEntries(
  node: PDFDict,
  out: Array<{key: string; fileSpec: PDFDict}>,
): void {
  const namesArr = node.lookup(PDFName.of('Names'));
  if (namesArr instanceof PDFArray) {
    for (let i = 0; i + 1 < namesArr.size(); i += 2) {
      const key = decodePdfStr(namesArr.lookup(i));
      const val = namesArr.lookup(i + 1);
      if (val instanceof PDFDict) {
        out.push({key, fileSpec: val});
      }
    }
  }
  const kidsArr = node.lookup(PDFName.of('Kids'));
  if (kidsArr instanceof PDFArray) {
    for (let i = 0; i < kidsArr.size(); i++) {
      const kid = kidsArr.lookup(i);
      if (kid instanceof PDFDict) {
        collectNameTreeEntries(kid, out);
      }
    }
  }
}

export async function listPdfAttachments(pdfBytes: Uint8Array): Promise<PdfAttachmentInfo[]> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const namesDict = doc.catalog.lookup(PDFName.of('Names'));
  if (!(namesDict instanceof PDFDict)) return [];
  const embeddedFiles = namesDict.lookup(PDFName.of('EmbeddedFiles'));
  if (!(embeddedFiles instanceof PDFDict)) return [];

  const rawEntries: Array<{key: string; fileSpec: PDFDict}> = [];
  collectNameTreeEntries(embeddedFiles, rawEntries);

  const result: PdfAttachmentInfo[] = [];
  for (const {key, fileSpec} of rawEntries) {
    const fileName =
      decodePdfStr(fileSpec.lookup(PDFName.of('UF'))) ||
      decodePdfStr(fileSpec.lookup(PDFName.of('F'))) ||
      key ||
      'attachment.bin';
    const description = decodePdfStr(fileSpec.lookup(PDFName.of('Desc'))) || undefined;
    const efDict = fileSpec.lookup(PDFName.of('EF'));
    if (!(efDict instanceof PDFDict)) continue;

    const stream = efDict.lookup(PDFName.of('UF')) ?? efDict.lookup(PDFName.of('F'));
    if (!(stream instanceof PDFStream)) continue;

    let data: Uint8Array;
    try {
      const rawContents = stream.getContents();
      const filter = stream.dict.lookup(PDFName.of('Filter'));
      const isFlate =
        (filter instanceof PDFName && filter.asString() === '/FlateDecode') ||
        (filter instanceof PDFArray &&
          filter.size() > 0 &&
          filter.lookup(0) instanceof PDFName &&
          (filter.lookup(0) as PDFName).asString() === '/FlateDecode');
      if (isFlate && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate');
        const writer = ds.writable.getWriter();
        void writer.write(new Uint8Array(rawContents));
        void writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        data = new Uint8Array(buf);
      } else {
        data = new Uint8Array(rawContents);
      }
    } catch {
      data = new Uint8Array(stream.getContents());
    }

    const subtype = decodePdfStr(stream.dict.lookup(PDFName.of('Subtype')));
    const mimeType = subtype ? subtype.replace(/#2F/gi, '/') : 'application/octet-stream';

    result.push({
      name: fileName,
      description,
      mimeType,
      size: data.byteLength,
      data,
    });
  }

  return result;
}

export async function addPdfAttachment(
  pdfBytes: Uint8Array,
  fileName: string,
  fileBytes: Uint8Array,
  options?: {mimeType?: string; description?: string},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  await doc.attach(fileBytes, fileName, {
    mimeType: options?.mimeType || 'application/octet-stream',
    description: options?.description || `Attached via eSZ OFFICE`,
    creationDate: new Date(),
    modificationDate: new Date(),
  });
  return doc.save();
}

export async function removePdfAttachment(
  pdfBytes: Uint8Array,
  fileName: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const namesDict = doc.catalog.lookup(PDFName.of('Names'));
  if (!(namesDict instanceof PDFDict)) return pdfBytes;
  const embeddedFiles = namesDict.lookup(PDFName.of('EmbeddedFiles'));
  if (!(embeddedFiles instanceof PDFDict)) return pdfBytes;

  const stripFromNode = (node: PDFDict) => {
    const namesArr = node.lookup(PDFName.of('Names'));
    if (namesArr instanceof PDFArray) {
      for (let i = namesArr.size() - 2; i >= 0; i -= 2) {
        const key = decodePdfStr(namesArr.lookup(i));
        const val = namesArr.lookup(i + 1);
        const uf = val instanceof PDFDict ? decodePdfStr(val.lookup(PDFName.of('UF'))) : '';
        const f = val instanceof PDFDict ? decodePdfStr(val.lookup(PDFName.of('F'))) : '';
        if (key === fileName || uf === fileName || f === fileName) {
          namesArr.remove(i + 1);
          namesArr.remove(i);
        }
      }
    }
    const kidsArr = node.lookup(PDFName.of('Kids'));
    if (kidsArr instanceof PDFArray) {
      for (let i = 0; i < kidsArr.size(); i++) {
        const kid = kidsArr.lookup(i);
        if (kid instanceof PDFDict) stripFromNode(kid);
      }
    }
  };

  stripFromNode(embeddedFiles);
  return doc.save();
}

/* -------------------------------------------------------------------------- */
/* Layers / Optional Content Groups (OCG)                                     */
/* -------------------------------------------------------------------------- */

export interface PdfLayerInfo {
  id: string;
  name: string;
  visible: boolean;
}

export async function extractPdfLayers(pdfBytes: Uint8Array): Promise<PdfLayerInfo[]> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const ocProps = doc.catalog.lookup(PDFName.of('OCProperties'));
  if (!(ocProps instanceof PDFDict)) return [];

  const ocgs = ocProps.lookup(PDFName.of('OCGs'));
  if (!(ocgs instanceof PDFArray)) return [];

  const offSet = new Set<string>();
  const defaultDict = ocProps.lookup(PDFName.of('D'));
  if (defaultDict instanceof PDFDict) {
    const offArr = defaultDict.lookup(PDFName.of('OFF'));
    if (offArr instanceof PDFArray) {
      for (let i = 0; i < offArr.size(); i++) {
        const ref = offArr.get(i);
        if (ref instanceof PDFRef) offSet.add(ref.toString());
      }
    }
  }

  const layers: PdfLayerInfo[] = [];
  for (let i = 0; i < ocgs.size(); i++) {
    const rawRef = ocgs.get(i);
    const dict = ocgs.lookup(i);
    if (!(dict instanceof PDFDict)) continue;
    const id = rawRef instanceof PDFRef ? rawRef.toString() : `ocg_${i}`;
    const name = decodePdfStr(dict.lookup(PDFName.of('Name'))) || `Layer ${i + 1}`;
    layers.push({
      id,
      name,
      visible: !offSet.has(id),
    });
  }
  return layers;
}

export async function setPdfLayerVisibility(
  pdfBytes: Uint8Array,
  visibilityById: Record<string, boolean>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const ocProps = doc.catalog.lookup(PDFName.of('OCProperties'));
  if (!(ocProps instanceof PDFDict)) return pdfBytes;

  const ocgs = ocProps.lookup(PDFName.of('OCGs'));
  if (!(ocgs instanceof PDFArray)) return pdfBytes;

  let defaultDict = ocProps.lookup(PDFName.of('D'));
  if (!(defaultDict instanceof PDFDict)) {
    defaultDict = doc.context.obj({BaseState: PDFName.of('ON')});
    ocProps.set(PDFName.of('D'), defaultDict);
  }

  const onRefs: PDFRef[] = [];
  const offRefs: PDFRef[] = [];
  for (let i = 0; i < ocgs.size(); i++) {
    const rawRef = ocgs.get(i);
    if (!(rawRef instanceof PDFRef)) continue;
    const id = rawRef.toString();
    const visible = visibilityById[id] ?? true;
    if (visible) onRefs.push(rawRef);
    else offRefs.push(rawRef);
  }

  (defaultDict as PDFDict).set(PDFName.of('ON'), doc.context.obj(onRefs));
  (defaultDict as PDFDict).set(PDFName.of('OFF'), doc.context.obj(offRefs));

  return doc.save();
}
