/** One atomic local record per calibration purpose binds its image to the complete saved geometry. */
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CuaFrame } from 'cortico-world-desktop-pet';
import { sameCalibrationSource } from './calibration.ts';
import { calibrationFitsBudget } from './detector.ts';
import type { DeltaCapture } from './engine-ipc.ts';
import { jpegSize } from './jpeg-size.ts';
import { DELTA_MAX_JPEG_BYTES } from './limits.ts';
import { lootCalibrationFitsBudget } from './loot-detector.ts';
import type { DeltaCalibration, DeltaCalibrationChannel, DeltaLootCalibration } from './protocol.ts';

type Calibration = DeltaCalibration | DeltaLootCalibration;
interface CalibrationRecord {
  version: 1;
  id: string;
  savedAt: string;
  frame: CuaFrame;
  calibration: Calibration;
  jpeg: string;
}
const channels = ['combat', 'loot'] as const;
const maxRecordBytes = Math.ceil(DELTA_MAX_JPEG_BYTES / 3) * 4 + 65_536;

export class CalibrationRecords {
  private records = new Map<DeltaCalibrationChannel, CalibrationRecord>();
  constructor(private readonly dataDir?: string) {
    for (const channel of channels) {
      try {
        const path = join(this.directory(false), `${channel}.json`), stat = lstatSync(path);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxRecordBytes) continue;
        const record = JSON.parse(readFileSync(path, 'utf8')) as CalibrationRecord;
        if (this.valid(channel, record)) this.records.set(channel, record);
      } catch { /* Missing or damaged optional evidence does not invalidate saved regions. */ }
    }
  }
  private directory(create: boolean): string {
    if (!this.dataDir) throw new Error('World data directory unavailable');
    let directory = resolve(this.dataDir);
    for (const component of ['worlds', 'delta', 'calibration-records']) {
      directory = join(directory, component);
      if (create && !lstatSync(directory, { throwIfNoEntry: false })) mkdirSync(directory, { mode: 0o700 });
      if (!lstatSync(directory).isDirectory()) throw new Error('Calibration record directory unavailable');
    }
    return directory;
  }
  private valid(channel: DeltaCalibrationChannel, record: CalibrationRecord): boolean {
    if (record?.version !== 1 || typeof record.id !== 'string' || !/^[\da-f-]{36}$/i.test(record.id)
      || typeof record.savedAt !== 'string' || !Number.isFinite(Date.parse(record.savedAt)) || typeof record.jpeg !== 'string'
      || record.jpeg.length > Math.ceil(DELTA_MAX_JPEG_BYTES / 3) * 4) return false;
    const frame = record.frame, bytes = Buffer.from(record.jpeg, 'base64'), size = jpegSize(bytes);
    if (!bytes.length || bytes.length > DELTA_MAX_JPEG_BYTES || !size || !frame || frame.mime !== 'image/jpeg'
      || typeof frame.frameId !== 'string' || !Number.isFinite(Date.parse(frame.capturedAt))
      || size.width !== frame.width || size.height !== frame.height || !frame.transform
      || ![frame.transform.originX, frame.transform.originY, frame.transform.scaleX, frame.transform.scaleY].every(Number.isFinite)
      || frame.transform.scaleX <= 0 || frame.transform.scaleY <= 0
      || !sameCalibrationSource(frame, record.calibration)) return false;
    return channel === 'combat' ? 'roi' in record.calibration && calibrationFitsBudget(record.calibration)
      : 'itemsRoi' in record.calibration && lootCalibrationFitsBudget(record.calibration);
  }
  matching(channel: DeltaCalibrationChannel, calibration: Calibration | null): CalibrationRecord | null {
    const record = this.records.get(channel);
    return record && calibration && isDeepStrictEqual(record.calibration, calibration) ? record : null;
  }
  save(channel: DeltaCalibrationChannel, calibration: Calibration, capture: DeltaCapture): void {
    let temporary: string | undefined;
    try {
      const record: CalibrationRecord = { version: 1, id: randomUUID(), savedAt: new Date().toISOString(),
        frame: structuredClone(capture.frame), calibration: structuredClone(calibration), jpeg: Buffer.from(capture.jpeg).toString('base64') };
      if (!this.valid(channel, record)) throw new Error('Invalid calibration image');
      const directory = this.directory(true), path = join(directory, `${channel}.json`), stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Calibration record unavailable');
      const content = JSON.stringify(record);
      if (Buffer.byteLength(content) > maxRecordBytes) throw new Error('Calibration record too large');
      temporary = join(directory, `${channel}-${record.id}.tmp`);
      writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 });
      renameSync(temporary, path);
      temporary = undefined;
      this.records.set(channel, record);
    } catch {
      this.clear(channel);
    } finally {
      if (temporary) { try { unlinkSync(temporary); } catch { /* Optional evidence remains unavailable. */ } }
    }
  }
  clear(channel: DeltaCalibrationChannel): void {
    this.records.delete(channel);
    try {
      const path = join(this.directory(false), `${channel}.json`), stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat?.isFile() && stat.nlink === 1) unlinkSync(path);
    } catch { /* A stale file is never readable without matching current calibration. */ }
  }
}
