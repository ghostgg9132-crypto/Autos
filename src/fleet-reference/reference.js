'use strict';

function photoKey(v) {
  const s=(v.marca+' '+v.modelo).toUpperCase();
  if(s.includes('PARTNER'))return 'partner'; if(s.includes('DZIRE'))return 'dzire'; if(s.includes('SWIFT'))return 'swift';
  if(s.includes('RAV'))return v.anio>=2021?'rav4_2021':'rav4'; if(s.includes('ACTYON'))return 'actyon';
  if(s.includes('SONET'))return 'sonet'; if(s.includes('SELTOS'))return 'seltos'; if(s.includes('F150'))return 'f150';
  if(s.includes('SM3'))return 'sm3'; if(s.includes('C350'))return 'c350'; if(s.includes('C180'))return 'c180';
  if(s.includes('VOYAGE'))return 'voyage'; if(s.includes('YARIS'))return s.includes('SPORT')?'yaris_sport':'yaris_sedan';
  if(s.includes('COROLLA'))return 'corolla'; if(s.includes('ML 350'))return 'ml350'; if(s.includes('316'))return 'bmw316';
  if(s.includes('NP300'))return 'navara'; if(s.includes('CIAZ'))return 'ciaz'; if(s.includes('DOKKER'))return 'dokker';
  if(s.includes('CAYENNE'))return 'cayenne'; if(s.includes('EXPLORER'))return 'explorer'; if(s.includes('328'))return 'bmw328';
  if(s.includes('S560'))return 's560'; if(s.includes('HUNTER'))return 'hunter'; if(s.includes('DFSK'))return 'dfsk500';
  if(s.includes('SYMBOL'))return 'symbol'; if(s.includes('GOLF'))return 'golf'; if(s.includes('1000 RR'))return 's1000rr';
  return '';
}
function category(v) {
  if(v.tipo==='FURGON')return 'Furgón de carga';if(v.tipo==='CAMIONETA')return 'Camioneta';if(v.tipo==='MOTO')return 'Moto';
  if(v.tipo==='STATION WAGON')return /SONET|SELTOS|DFSK/.test(v.marca+' '+v.modelo) ? 'Crossover' : 'SUV';
  if(v.marca==='DFSK')return 'Crossover';
  if(/SWIFT(?! DZIRE)|YARIS SPORT|GOLF/.test(v.modelo))return 'Hatchback';return 'Sedán';
}

function displayRate(unit) {
  const key = photoKey(unit);
  const poster = {
    rav4: 150, rav4_2021: 150, seltos: 150, ml350: 190,
    cayenne: 280, explorer: 150
  };
  if (poster[key]) return { usd: poster[key], poster: true };

  // Valores iniciales de catálogo por familia.
  const estimated = {
    partner: 32, dokker: 32, swift: 30, dzire: 32, yaris_sport: 30, yaris_sedan: 32,
    sm3: 32, voyage: 35, symbol: 32, ciaz: 36, corolla: 42, golf: 50,
    actyon: 55, navara: 65, hunter: 65, f150: 115,
    sonet: 62, dfsk500: 58, bmw316: 85, bmw328: 105,
    c180: 90, c350: 110, s560: 175, s1000rr: 155
  };
  if (!estimated[key]) throw new Error('Falta una tarifa para una familia de vehículos.');
  return { usd: estimated[key], poster: false };
}


const categoryNames = { 'SUV':'SUV', 'Citycar':'auto urbano compacto', 'Hatchback':'hatchback', 'Sedán':'sedán',
  'Coupé':'coupé', 'Crossover':'crossover', 'Station wagon':'familiar', 'Camioneta':'camioneta',
  'Van de pasajeros':'van de pasajeros', 'Furgón de carga':'furgón de carga', 'Moto':'motocicleta' };

function vehicleCopy(unit) {
  const source = unit.descripcion || '';
  const [commercial, ...credit] = source.split(/Imagen referencial:\s*/i);
  const imported = /^Confirma ubicación, disponibilidad y condiciones con el vendedor\./i.test(commercial);
  const demo = source.startsWith('PRUEBA:');
  const cleaned = commercial.replace(/^PRUEBA:\s*/,'').replace(/https?:\/\/[^\s]+/gi,'').trim();
  const model = [unit.marca,unit.modelo].filter(Boolean).join(' ');
  const category = categoryNames[unit.categoria];
  const fallback = category ? model + ' en formato ' + category + '.' : model + ' de la flota de Rental MVV.';
  const bmw = unit.marca === 'BMW' && unit.modelo === '640i 3.0 TwinPower Turbo' && cleaned.startsWith('Coupé de dos puertas');
  const description = bmw ? 'El BMW 640i es un coupé de dos puertas con motor de seis cilindros en línea.' :
    imported || !cleaned || demo ? fallback : cleaned;
  return { description, credit:credit.join('Imagen referencial: ').trim(), referential:credit.length > 0 || demo };
}

module.exports = { photoKey, category, displayRate, vehicleCopy };
