'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { open } = require('./db');

const directory = path.join(__dirname, 'fleet-reference');
const images = require('./fleet-reference/fuentes-imagenes.json');
const replacements = new Map(images.filter(image => image.reemplaza_sha256).map(image =>
  [image.reemplaza_sha256, readFileSync(path.join(directory,image.archivo))]));

if (!path.isAbsolute(process.env.DB_PATH || '')) throw new Error('Configure DB_PATH como ruta absoluta.');
const db = open();
try {
  db.exec('BEGIN IMMEDIATE');
  const rows = db.prepare(`SELECT f.publicacion_id,f.foto,p.descripcion FROM fotos_mercado f
    JOIN publicaciones p ON p.id=f.publicacion_id WHERE p.descripcion LIKE '%Imagen referencial:%'`).all();
  const updatePhoto = db.prepare('UPDATE fotos_mercado SET foto=?,actualizado=? WHERE publicacion_id=?');
  const updateListing = db.prepare('UPDATE publicaciones SET descripcion=? WHERE id=?');
  let updated = 0;
  for (const row of rows) {
    const replacement = replacements.get(createHash('sha256').update(row.foto).digest('hex'));
    if (!replacement) continue;
    const position = row.descripcion.indexOf('Imagen referencial:');
    const description = row.descripcion.slice(0,position) + 'Imagen referencial: ilustración generada del modelo.';
    updatePhoto.run(replacement,Date.now(),row.publicacion_id);
    updateListing.run(description,row.publicacion_id);
    updated++;
  }
  db.exec('COMMIT');
  console.log(`Fotografías referenciales actualizadas: ${updated}.`);
} finally {
  db.close();
}
