// City names for the world's busiest airports; any other code is shown as the code itself.
const AIRPORT_CITIES: Record<string, string> = {
  AKL: "Auckland",
  AMS: "Amsterdam",
  ATL: "Atlanta",
  AUS: "Austin",
  AYT: "Antalya",
  BCN: "Barcelona",
  BKK: "Bangkok",
  BLR: "Bengaluru",
  BNE: "Brisbane",
  BOG: "Bogotá",
  BOM: "Mumbai",
  BOS: "Boston",
  BWI: "Baltimore",
  CAN: "Guangzhou",
  CDG: "Paris",
  CGK: "Jakarta",
  CLT: "Charlotte",
  CPH: "Copenhagen",
  CTU: "Chengdu",
  CUN: "Cancún",
  DCA: "Washington",
  DEL: "Delhi",
  DEN: "Denver",
  DFW: "Dallas",
  DOH: "Doha",
  DTW: "Detroit",
  DUB: "Dublin",
  DXB: "Dubai",
  EWR: "Newark",
  FCO: "Rome",
  FLL: "Fort Lauderdale",
  FRA: "Frankfurt",
  GRU: "São Paulo",
  HKG: "Hong Kong",
  HND: "Tokyo",
  HNL: "Honolulu",
  IAD: "Washington",
  IAH: "Houston",
  ICN: "Seoul",
  IST: "Istanbul",
  JED: "Jeddah",
  JFK: "New York",
  JNB: "Johannesburg",
  KUL: "Kuala Lumpur",
  LAS: "Las Vegas",
  LAX: "Los Angeles",
  LGA: "New York",
  LGW: "London",
  LHR: "London",
  LIM: "Lima",
  LIS: "Lisbon",
  MAD: "Madrid",
  MAN: "Manchester",
  MCO: "Orlando",
  MDW: "Chicago",
  MEL: "Melbourne",
  MEX: "Mexico City",
  MIA: "Miami",
  MNL: "Manila",
  MSP: "Minneapolis",
  MUC: "Munich",
  NRT: "Tokyo",
  ORD: "Chicago",
  ORY: "Paris",
  OSL: "Oslo",
  PDX: "Portland",
  PEK: "Beijing",
  PHL: "Philadelphia",
  PHX: "Phoenix",
  PMI: "Palma de Mallorca",
  PVG: "Shanghai",
  RUH: "Riyadh",
  SAN: "San Diego",
  SCL: "Santiago",
  SEA: "Seattle",
  SFO: "San Francisco",
  SGN: "Ho Chi Minh City",
  SIN: "Singapore",
  SLC: "Salt Lake City",
  STN: "London",
  SYD: "Sydney",
  SZX: "Shenzhen",
  TPA: "Tampa",
  TPE: "Taipei",
  VIE: "Vienna",
  YVR: "Vancouver",
  YYZ: "Toronto",
  ZRH: "Zurich",
};

// Booking confirmations name the regional operator as well; show only the airline the ticket was sold by.
const AIRLINE_ALIASES: Record<string, string> = {
  "Alaska Airlines / Horizon Air DBA Alaska Horizon": "Alaska",
  "American Airlines / Envoy Air DBA American Eagle": "American",
  "Delta Air Lines / SkyWest DBA Delta Connection": "Delta",
  "United Airlines / SkyWest DBA United Express": "United",
};

export function airlineDisplay(name: string) {
  return (
    AIRLINE_ALIASES[name] ??
    name.replace(/\s*\((Economy|First Class|First|Business|Premium economy)\)/gi, "")
  );
}

export function routeDisplay(route: string) {
  const text = route.split(" (")[0];
  const codes = text.match(/\b[A-Z]{3}\b/g) ?? [];
  const roundTrip = codes.length > 2 && codes[0] === codes.at(-1);
  if (!codes.length) return { title: route, roundTrip: false };
  const city = (code: string) => AIRPORT_CITIES[code] ?? code;
  const title =
    roundTrip && codes.length === 3
      ? `${city(codes[0])} → ${city(codes[1])}`
      : text.replace(/\b[A-Z]{3}\b/g, city).replace(/-/g, " → ");
  return { title, roundTrip };
}
