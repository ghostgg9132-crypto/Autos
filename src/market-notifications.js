'use strict';

const kinds = ['solicitud_cliente', 'solicitud_empresa', 'cotizacion'];
const delays = [30_000, 120_000, 600_000];
const automaticAttempts = delays.length + 1;
const manualLimit = 2;
const claimDuration = 60_000;
const batchSize = 20;

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notificaciones_mercado (
      id INTEGER PRIMARY KEY,
      folio TEXT NOT NULL REFERENCES solicitudes_arriendo(id),
      tipo TEXT NOT NULL CHECK(tipo IN ('solicitud_cliente','solicitud_empresa','cotizacion')),
      version INTEGER NOT NULL,
      estado TEXT NOT NULL DEFAULT 'pendiente'
        CHECK(estado IN ('pendiente','enviando','enviada','fallida','omitida')),
      intentos INTEGER NOT NULL DEFAULT 0,
      manuales INTEGER NOT NULL DEFAULT 0,
      intento_siguiente INTEGER NOT NULL DEFAULT 0,
      bloqueado_hasta INTEGER NOT NULL DEFAULT 0,
      enviado INTEGER,
      causa TEXT,
      UNIQUE(folio,tipo,version)
    );
    CREATE INDEX IF NOT EXISTS ix_notificaciones_mercado_cola
      ON notificaciones_mercado(estado,intento_siguiente,bloqueado_hasta);
  `);
}

function checkKey(folio, kind, version) {
  if (!/^SA-[a-f0-9]{24}$/.test(folio || '') || !kinds.includes(kind) ||
      !Number.isSafeInteger(version) || (kind === 'cotizacion' ? version < 1 : version !== 0)) {
    throw Object.assign(new Error('Indique un aviso válido de la solicitud.'), { status:400 });
  }
}

function enqueue(db, folio, kind, version = 0) {
  checkKey(folio,kind,version);
  if (kind === 'cotizacion') {
    db.prepare(`UPDATE notificaciones_mercado SET estado='omitida',intento_siguiente=0,causa=NULL
      WHERE folio=? AND tipo='cotizacion' AND version<? AND estado IN ('pendiente','fallida')`).run(folio,version);
  }
  db.prepare('INSERT OR IGNORE INTO notificaciones_mercado(folio,tipo,version) VALUES(?,?,?)').run(folio,kind,version);
}

function view(row) {
  const { folio, tipo, version, estado, intentos, manuales, intento_siguiente, enviado, causa } = row;
  return { folio,tipo,version,estado,intentos,intento_siguiente,enviado,causa,
    puede_reintentar:manuales < manualLimit && intentos > 0 &&
      (estado === 'fallida' || (estado === 'pendiente' && intento_siguiente > 0)) };
}

function statuses(db, folio, version) {
  return db.prepare(`SELECT * FROM notificaciones_mercado
    WHERE folio=? AND (tipo<>'cotizacion' OR version=?) ORDER BY id`).all(folio,version ?? 0).map(view);
}

function failures(db) {
  return db.prepare(`SELECT * FROM notificaciones_mercado
    WHERE estado='fallida' ORDER BY id DESC LIMIT 150`).all().map(view);
}

function manualRetry(db, folio, kind, version = 0) {
  checkKey(folio,kind,version);
  const row = db.prepare(`UPDATE notificaciones_mercado SET estado='pendiente',intento_siguiente=0,manuales=manuales+1
    WHERE folio=? AND tipo=? AND version=? AND intentos>0 AND manuales<?
      AND (estado='fallida' OR (estado='pendiente' AND intento_siguiente>0))
    RETURNING *`).get(folio,kind,version,manualLimit);
  if (!row) throw Object.assign(new Error('El aviso ya se envió, está en proceso o agotó los reintentos manuales.'), { status:409 });
  return view(row);
}

function createDispatcher(db, resolve, { send = (...args) => require('./mail').send(...args), now = Date.now } = {}) {
  async function deliver({ folio = null, kind = null, version = null } = {}) {
    const release = db.prepare(`UPDATE notificaciones_mercado
      SET estado=CASE WHEN intentos<? THEN 'pendiente' ELSE 'fallida' END,
        intento_siguiente=?,bloqueado_hasta=0,causa='ENVIO_SIN_CONFIRMACION'
      WHERE estado='enviando' AND bloqueado_hasta<=?`);
    const take = db.prepare(`UPDATE notificaciones_mercado
      SET estado='enviando',intentos=intentos+1,bloqueado_hasta=?
      WHERE id=(SELECT id FROM notificaciones_mercado WHERE estado='pendiente' AND intento_siguiente<=?
        AND (? IS NULL OR folio=?) AND (? IS NULL OR tipo=?) AND (? IS NULL OR version=?) ORDER BY id LIMIT 1)
      RETURNING *`);
    const finish = db.prepare(`UPDATE notificaciones_mercado
      SET estado=?,enviado=?,intento_siguiente=?,causa=?,bloqueado_hasta=0
      WHERE id=? AND estado='enviando' AND bloqueado_hasta=?`);

    for (let i = 0; i < batchSize; i++) {
      const tick = now();
      release.run(automaticAttempts,tick,tick);
      const row = take.get(tick+claimDuration,tick,folio,folio,kind,kind,version,version);
      if (!row) break;
      try {
        const destination = await resolve({ folio:row.folio, kind:row.tipo, version:row.version });
        if (!destination) {
          finish.run('omitida',null,0,null,row.id,row.bloqueado_hasta);
          continue;
        }
        await send(destination.to,row.tipo,destination.data,{ notificationId:`${row.folio}-${row.tipo}-${row.version}` });
        finish.run('enviada',now(),0,null,row.id,row.bloqueado_hasta);
      } catch {
        const retry = row.intentos < automaticAttempts;
        const failed = finish.run(retry ? 'pendiente' : 'fallida',null,retry ? now()+delays[row.intentos-1] : 0,'ENVIO_RECHAZADO',row.id,row.bloqueado_hasta);
        if (!retry && failed.changes) console.warn('Aviso de mercado por revisar:',row.folio,row.tipo,row.version);
      }
    }
  }

  function start() {
    const scan = () => void deliver().catch(() => console.warn('No se pudo revisar la cola de avisos de mercado.'));
    const timer = setInterval(scan,15_000);
    timer.unref();
    scan();
    return () => clearInterval(timer);
  }
  return { deliver,start };
}

module.exports = { init,enqueue,statuses,failures,manualRetry,createDispatcher };
