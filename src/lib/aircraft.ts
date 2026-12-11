export type Category = 'Widebody' | 'Narrowbody' | 'Regional jet' | 'Turboprop';

export interface AircraftType {
  id: string;
  manufacturer: string;
  model: string;
  icao: string;
  category: Category;
  seats: number; // typical two-class layout
  rangeKm: number;
  cruiseKmh: number;
}

// Figures are typical published values, rounded.
const raw: [string, string, string, string, Category, number, number, number][] = [
  // id, manufacturer, model, icao, category, seats, range km, cruise km/h
  ['a220-100', 'Airbus', 'A220-100', 'BCS1', 'Narrowbody', 120, 6390, 829],
  ['a220-300', 'Airbus', 'A220-300', 'BCS3', 'Narrowbody', 140, 6300, 829],
  ['a318', 'Airbus', 'A318', 'A318', 'Narrowbody', 107, 5750, 828],
  ['a319', 'Airbus', 'A319ceo', 'A319', 'Narrowbody', 124, 6900, 828],
  ['a320', 'Airbus', 'A320ceo', 'A320', 'Narrowbody', 150, 6150, 833],
  ['a321', 'Airbus', 'A321ceo', 'A321', 'Narrowbody', 185, 5950, 833],
  ['a319neo', 'Airbus', 'A319neo', 'A19N', 'Narrowbody', 140, 6850, 828],
  ['a320neo', 'Airbus', 'A320neo', 'A20N', 'Narrowbody', 165, 6300, 833],
  ['a321neo', 'Airbus', 'A321neo', 'A21N', 'Narrowbody', 206, 6850, 833],
  ['a321lr', 'Airbus', 'A321LR', 'A21N', 'Narrowbody', 206, 7400, 833],
  ['a321xlr', 'Airbus', 'A321XLR', 'A21N', 'Narrowbody', 200, 8700, 833],
  ['a330-200', 'Airbus', 'A330-200', 'A332', 'Widebody', 247, 13450, 871],
  ['a330-300', 'Airbus', 'A330-300', 'A333', 'Widebody', 277, 11750, 871],
  ['a330-800', 'Airbus', 'A330-800', 'A338', 'Widebody', 257, 15090, 871],
  ['a330-900', 'Airbus', 'A330-900', 'A339', 'Widebody', 287, 13330, 871],
  ['a340-300', 'Airbus', 'A340-300', 'A343', 'Widebody', 295, 13700, 871],
  ['a340-600', 'Airbus', 'A340-600', 'A346', 'Widebody', 380, 14450, 881],
  ['a350-900', 'Airbus', 'A350-900', 'A359', 'Widebody', 315, 15000, 903],
  ['a350-900ulr', 'Airbus', 'A350-900ULR', 'A359', 'Widebody', 161, 18000, 903],
  ['a350-1000', 'Airbus', 'A350-1000', 'A35K', 'Widebody', 369, 16100, 903],
  ['a380', 'Airbus', 'A380-800', 'A388', 'Widebody', 545, 15000, 903],

  ['b717', 'Boeing', '717-200', 'B712', 'Narrowbody', 106, 3815, 811],
  ['b737-700', 'Boeing', '737-700', 'B737', 'Narrowbody', 140, 6370, 842],
  ['b737-800', 'Boeing', '737-800', 'B738', 'Narrowbody', 172, 5436, 842],
  ['b737-900er', 'Boeing', '737-900ER', 'B739', 'Narrowbody', 178, 5460, 842],
  ['b737-max7', 'Boeing', '737 MAX 7', 'B37M', 'Narrowbody', 153, 7130, 839],
  ['b737-max8', 'Boeing', '737 MAX 8', 'B38M', 'Narrowbody', 178, 6570, 839],
  ['b737-max9', 'Boeing', '737 MAX 9', 'B39M', 'Narrowbody', 193, 6570, 839],
  ['b737-max10', 'Boeing', '737 MAX 10', 'B3XM', 'Narrowbody', 204, 6110, 839],
  ['b757-200', 'Boeing', '757-200', 'B752', 'Narrowbody', 200, 7250, 850],
  ['b757-300', 'Boeing', '757-300', 'B753', 'Narrowbody', 243, 6295, 850],
  ['b767-300er', 'Boeing', '767-300ER', 'B763', 'Widebody', 218, 11070, 851],
  ['b767-400er', 'Boeing', '767-400ER', 'B764', 'Widebody', 245, 10415, 851],
  ['b747-400', 'Boeing', '747-400', 'B744', 'Widebody', 416, 13450, 913],
  ['b747-8', 'Boeing', '747-8I', 'B748', 'Widebody', 410, 14310, 917],
  ['b777-200er', 'Boeing', '777-200ER', 'B772', 'Widebody', 313, 13080, 892],
  ['b777-200lr', 'Boeing', '777-200LR', 'B77L', 'Widebody', 317, 15840, 892],
  ['b777-300er', 'Boeing', '777-300ER', 'B77W', 'Widebody', 396, 13650, 892],
  ['b777-8', 'Boeing', '777-8', 'B778', 'Widebody', 384, 16190, 905],
  ['b777-9', 'Boeing', '777-9', 'B779', 'Widebody', 426, 13500, 905],
  ['b787-8', 'Boeing', '787-8', 'B788', 'Widebody', 248, 13530, 903],
  ['b787-9', 'Boeing', '787-9', 'B789', 'Widebody', 296, 14010, 903],
  ['b787-10', 'Boeing', '787-10', 'B78X', 'Widebody', 336, 11730, 903],

  ['erj135', 'Embraer', 'ERJ 135', 'E135', 'Regional jet', 37, 3240, 760],
  ['erj145', 'Embraer', 'ERJ 145', 'E145', 'Regional jet', 50, 2870, 760],
  ['e170', 'Embraer', 'E170', 'E170', 'Regional jet', 72, 3980, 800],
  ['e175', 'Embraer', 'E175', 'E75L', 'Regional jet', 78, 4070, 800],
  ['e190', 'Embraer', 'E190', 'E190', 'Regional jet', 100, 4540, 810],
  ['e195', 'Embraer', 'E195', 'E195', 'Regional jet', 116, 4260, 810],
  ['e175-e2', 'Embraer', 'E175-E2', 'E275', 'Regional jet', 88, 3735, 820],
  ['e190-e2', 'Embraer', 'E190-E2', 'E290', 'Regional jet', 104, 5280, 820],
  ['e195-e2', 'Embraer', 'E195-E2', 'E295', 'Regional jet', 132, 4815, 820],

  ['arj21', 'COMAC', 'C909 (ARJ21-700)', 'AJ27', 'Regional jet', 90, 3700, 828],
  ['c919', 'COMAC', 'C919', 'C919', 'Narrowbody', 168, 4075, 834],
  ['c919er', 'COMAC', 'C919 ER', 'C919', 'Narrowbody', 168, 5555, 834],

  ['crj200', 'Mitsubishi', 'CRJ200', 'CRJ2', 'Regional jet', 50, 3150, 786],
  ['crj700', 'Mitsubishi', 'CRJ700', 'CRJ7', 'Regional jet', 70, 3045, 828],
  ['crj900', 'Mitsubishi', 'CRJ900', 'CRJ9', 'Regional jet', 76, 2955, 830],
  ['crj1000', 'Mitsubishi', 'CRJ1000', 'CRJX', 'Regional jet', 100, 3005, 830],
  ['spacejet-m90', 'Mitsubishi', 'SpaceJet M90', 'MRJ9', 'Regional jet', 88, 3770, 829],

  ['dhc6', 'De Havilland Canada', 'DHC-6 Twin Otter', 'DHC6', 'Turboprop', 19, 1480, 338],
  ['dhc7', 'De Havilland Canada', 'Dash 7', 'DHC7', 'Turboprop', 50, 1280, 436],
  ['dash8-100', 'De Havilland Canada', 'Dash 8-100', 'DH8A', 'Turboprop', 37, 1890, 500],
  ['dash8-200', 'De Havilland Canada', 'Dash 8-200', 'DH8B', 'Turboprop', 37, 1710, 537],
  ['dash8-300', 'De Havilland Canada', 'Dash 8-300', 'DH8C', 'Turboprop', 50, 1560, 528],
  ['dash8-400', 'De Havilland Canada', 'Dash 8-400', 'DH8D', 'Turboprop', 78, 2040, 667],
];

export const AIRCRAFT: AircraftType[] = raw.map(([id, manufacturer, model, icao, category, seats, rangeKm, cruiseKmh]) => ({
  id,
  manufacturer,
  model,
  icao,
  category,
  seats,
  rangeKm,
  cruiseKmh,
}));

export const MANUFACTURERS = ['Airbus', 'Boeing', 'Embraer', 'COMAC', 'Mitsubishi', 'De Havilland Canada'];

const byId = new Map(AIRCRAFT.map((a) => [a.id, a]));
export function aircraftById(id: string | undefined | null): AircraftType | undefined {
  return id ? byId.get(id) : undefined;
}

export function aircraftLabel(id: string | undefined | null): string {
  const a = aircraftById(id);
  if (!a) return '';
  return a.manufacturer === 'Boeing' ? `B${a.model}` : a.model;
}
