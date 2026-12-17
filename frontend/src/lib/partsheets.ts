// The part sheets: one for each top-level category. A sheet says where the system sits on the car
// (for the car map), which drawing goes with each part type, and one tip on what to change together.
// Names, counts and listings always come from the server, so a category an admin adds later still
// shows up on its sheet (with a plain box drawing until one is added here).

export interface PartSheet {
  /** Slug of the top-level category. */
  slug: string;
  /** Shown when the store has no category with this slug (the admin renamed or removed it). */
  name: string;
  /** One line under the title. */
  about: string;
  /** Where the numbered pin sits on the car map (1000 × 540 drawing). */
  pin: [number, number];
  /** The spot on the car the pin points at. */
  anchor: [number, number];
  /** Child category slug → name of its drawing in ui/partglyphs.ts. */
  parts: Record<string, string>;
  /** Good to know: one tip, and the part types it talks about (they may sit on another sheet). */
  tip: string;
  tipParts: string[];
}

export const PART_SHEETS: PartSheet[] = [
  {
    slug: "brakes",
    name: "Brakes",
    about: "Everything that stops the car: the pads and discs at the wheels, and the hydraulics that work them.",
    pin: [235, 482], anchor: [235, 360],
    parts: {
      "brake-pads": "pads", "brake-discs": "disc", "brake-shoes": "shoes", "brake-fluid": "brakeFluid", "brake-drums": "drum",
      "brake-calipers": "caliper", "brake-master-cylinders": "masterCyl", "wheel-cylinders": "wheelCyl", "brake-hoses-pipes": "brakeHose",
      "brake-boosters": "booster", "handbrake-cables": "handCable", "abs-sensors-units": "absSensor",
    },
    tip: "Fitting new pads? Check the disc thickness, and change the brake fluid if it is over two years old.",
    tipParts: ["brake-discs", "brake-fluid"],
  },
  {
    slug: "filters",
    name: "Filters",
    about: "The filters every service needs, for oil, air, cabin air and fuel.",
    pin: [262, 104], anchor: [249, 265],
    parts: {
      "oil-filters": "oilFilter", "air-filters": "airFilter", "cabin-filters": "cabinFilter", "fuel-filters": "fuelFilter",
      "transmission-filters": "transFilter", "filter-service-kits": "filterKit",
    },
    tip: "Change the oil filter with every oil change. Air and cabin filters clog faster on dusty roads.",
    tipParts: ["oil-filters", "air-filters", "cabin-filters"],
  },
  {
    slug: "engine",
    name: "Engine",
    about: "Ignition, timing and sealing parts for petrol and diesel engines, from spark plugs to overhaul kits.",
    pin: [190, 116], anchor: [206, 300],
    parts: {
      "spark-plugs": "sparkPlug", "timing-belts": "timingBelt", "gaskets": "gasketSet", "engine-mounts": "engineMount", "glow-plugs": "glowPlug",
      "timing-chains-kits": "timingChain", "drive-belts": "driveBelt", "belt-tensioners-pulleys": "tensioner", "head-gaskets": "headGasket",
      "oil-seals": "oilSeal", "pistons-rings": "piston", "engine-bearings": "bearings", "valves-valve-train": "valves", "cylinder-heads": "cylHead",
      "oil-pumps": "oilPump", "oil-sumps": "sump", "turbochargers": "turbo", "egr-valves": "egrValve", "engine-overhaul-kits": "overhaulKit",
    },
    tip: "Replacing the timing belt? Change the tensioner and the water pump at the same visit. The labour is the same.",
    tipParts: ["timing-belts", "belt-tensioners-pulleys", "water-pumps"],
  },
  {
    slug: "fuel-system",
    name: "Fuel System",
    about: "Parts that store fuel and deliver it to the engine, for petrol, diesel and CNG cars.",
    pin: [700, 478], anchor: [705, 335],
    parts: {
      "fuel-pumps": "fuelPump", "fuel-injectors": "injector", "fuel-tanks-caps": "fuelTank", "fuel-hoses-pipes": "fuelHose",
      "throttle-bodies": "throttle", "carburettors": "carb", "fuel-pressure-regulators": "regulator", "cng-lpg-kit-parts": "cngCyl",
    },
    tip: "A weak fuel pump often shows first as hard starting. Fit a new fuel filter with a new pump.",
    tipParts: ["fuel-pumps", "fuel-filters"],
  },
  {
    slug: "exhaust-emission",
    name: "Exhaust & Emission",
    about: "The pipes, silencers and emission parts that run under the car from the engine to the tail.",
    pin: [890, 478], anchor: [878, 384],
    parts: {
      "silencers-mufflers": "muffler", "exhaust-pipes": "exPipe", "catalytic-converters": "catConv", "diesel-particulate-filters": "dpf",
      "exhaust-gaskets-mounts": "exMount", "oxygen-sensors": "o2Sensor",
    },
    tip: "A rattle or a louder exhaust usually means a tired mount or gasket. It is cheap to fix early.",
    tipParts: ["exhaust-gaskets-mounts", "silencers-mufflers"],
  },
  {
    slug: "suspension-steering",
    name: "Suspension & Steering",
    about: "Shock absorbers, arms, joints and steering parts that keep the car steady and pointing straight.",
    pin: [330, 478], anchor: [262, 310],
    parts: {
      "shock-absorbers": "shock", "control-arms": "controlArm", "tie-rod-ends": "tieRod", "link-rods": "linkRod", "struts-strut-mounts": "strut",
      "coil-springs": "coilSpring", "leaf-springs": "leafSpring", "ball-joints": "ballJoint", "suspension-bushes": "bush",
      "stabiliser-bars-bushes": "stabBar", "steering-racks": "rack", "power-steering-pumps": "psPump", "steering-columns-shafts": "column",
    },
    tip: "Replace shock absorbers and link rods in pairs, left and right, so the car sits level.",
    tipParts: ["shock-absorbers", "link-rods"],
  },
  {
    slug: "wheels-tyres",
    name: "Wheels & Tyres",
    about: "Tyres, wheels, bearings and the small parts that hold them on.",
    pin: [795, 482], anchor: [800, 400],
    parts: {
      "wheel-bearings-hubs": "hub", "tyres": "tyre", "alloy-wheels": "alloy", "steel-wheels": "steelWheel", "wheel-caps-covers": "wheelCap",
      "wheel-nuts-bolts": "wheelNuts", "tubes-valves": "tubeValve",
    },
    tip: "A humming noise that changes with speed points to a wheel bearing. Check the wheel nuts after any tyre work.",
    tipParts: ["wheel-bearings-hubs", "wheel-nuts-bolts"],
  },
  {
    slug: "clutch-transmission",
    name: "Clutch & Transmission",
    about: "The clutch, gearbox and shafts that carry power from the engine to the wheels.",
    pin: [425, 478], anchor: [300, 318],
    parts: {
      "clutch-kits": "clutchKit", "clutch-cables": "clutchCable", "clutch-plates": "clutchPlate", "pressure-plates": "pressurePlate",
      "release-bearings": "releaseBearing", "clutch-master-slave-cylinders": "clutchCyl", "flywheels": "flywheel", "gearbox-parts": "gearbox",
      "gear-cables-linkages": "gearLinkage", "drive-shafts-cv-joints": "driveShaft", "cv-boots": "cvBoot", "propeller-shafts": "propShaft",
      "differential-parts": "differential",
    },
    tip: "Change the clutch plate, pressure plate and release bearing together. A clutch kit has all three.",
    tipParts: ["clutch-kits", "release-bearings"],
  },
  {
    slug: "electricals",
    name: "Electricals",
    about: "Battery, charging, starting, and the sensors and switches around the car.",
    pin: [334, 116], anchor: [311, 263],
    parts: {
      "batteries": "battery", "alternators": "alternator", "starter-motors": "starter", "sensors": "genSensor", "ignition-coils": "ignCoil",
      "horns": "horn", "fuses-relays": "fuseRelay", "switches": "switchStalk", "wiring-harnesses-connectors": "harness",
      "power-window-motors-regulators": "windowMotor", "wiper-motors": "wiperMotor", "ecus-control-modules": "ecu", "keys-remotes-locks": "keyFob",
      "instrument-clusters": "cluster",
    },
    tip: "Slow cranking? Test the battery first. If it is healthy, look at the alternator and the starter motor.",
    tipParts: ["batteries", "alternators", "starter-motors"],
  },
  {
    slug: "lighting",
    name: "Lighting",
    about: "Headlights, tail lights, bulbs and every other lamp on the car.",
    pin: [52, 196], anchor: [90, 288],
    parts: {
      "headlights": "headlight", "tail-lights": "tailLight", "bulbs": "bulb", "fog-lamps": "fogLamp", "indicators-side-markers": "indicator",
      "drls-led-lights": "drl", "number-plate-lights": "plateLight", "interior-lights": "cabinLight",
    },
    tip: "Replace headlight bulbs in pairs so both sides are equally bright.",
    tipParts: ["bulbs", "headlights"],
  },
  {
    slug: "cooling",
    name: "Cooling",
    about: "The radiator, pump, hoses and coolant that keep the engine at the right temperature.",
    pin: [118, 150], anchor: [111, 300],
    parts: {
      "radiators": "radiator", "water-pumps": "waterPump", "thermostats": "thermostat", "coolant": "coolant", "radiator-fans": "radFan",
      "radiator-hoses": "radHose", "radiator-caps": "radCap", "expansion-tanks": "expTank", "intercoolers": "intercooler",
    },
    tip: "Fitting a new water pump or radiator? Refill with fresh coolant and fit a new radiator cap.",
    tipParts: ["coolant", "radiator-caps"],
  },
  {
    slug: "ac-heating",
    name: "AC & Heating",
    about: "Compressor, condenser, cooling coil and blower for the air conditioning and heater.",
    pin: [406, 96], anchor: [392, 278],
    parts: {
      "ac-compressors": "acCompressor", "ac-condensers": "condenser", "evaporators-cooling-coils": "evaporator", "blower-motors": "blower",
      "expansion-valves": "expValve", "ac-hoses-pipes": "acHose", "heater-cores": "heaterCore", "ac-gas-compressor-oil": "acGas",
    },
    tip: "Weak cooling is often a blocked cabin filter or low gas. Check both before changing the compressor.",
    tipParts: ["cabin-filters", "ac-gas-compressor-oil"],
  },
  {
    slug: "body-exterior",
    name: "Body & Exterior",
    about: "Panels, glass, mirrors, wipers and trim for the outside of the car.",
    pin: [668, 304], anchor: [668, 304],
    parts: {
      "mirrors": "mirror", "wiper-blades": "wiperBlade", "bumpers": "bumper", "bonnets": "bonnet", "fenders": "fender", "doors-door-parts": "door",
      "door-handles": "doorHandle", "grilles": "grille", "windshields-glass": "windshield", "mud-flaps": "mudFlap",
      "body-mouldings-cladding": "moulding", "weather-strips": "weatherStrip", "emblems-badges": "emblem", "boot-bonnet-struts": "gasStrut",
      "washer-tanks-pumps": "washerTank",
    },
    tip: "Change wiper blades before the monsoon, and top up the washer fluid when you do.",
    tipParts: ["wiper-blades", "windshield-washer-fluid"],
  },
  {
    slug: "interior",
    name: "Interior",
    about: "Seats, mats, trim and controls inside the cabin.",
    pin: [520, 216], anchor: [520, 216],
    parts: {
      "seat-covers": "seat", "floor-mats": "floorMat", "steering-wheels-covers": "steeringWheel", "dashboard-parts": "dashboard",
      "door-trims": "doorTrim", "seat-belts": "seatBelt", "gear-knobs": "gearKnob", "pedals-pads": "pedals", "sun-visors-shades": "sunVisor",
      "interior-handles-switch-panels": "switchPanel",
    },
    tip: "Seat covers and floor mats are cut to the car model. Add your car to see the ones that fit.",
    tipParts: ["seat-covers", "floor-mats"],
  },
  {
    slug: "oils-fluids",
    name: "Oils & Fluids",
    about: "Engine oil, gear oil and every other fluid the car needs.",
    pin: [140, 478], anchor: [200, 342],
    parts: {
      "engine-oil": "engineOil", "gear-oil": "gearOil", "automatic-transmission-fluid": "atf", "power-steering-fluid": "psFluid", "grease": "grease",
      "adblue-def": "adblue", "additives-cleaners": "additive", "windshield-washer-fluid": "washerFluid",
    },
    tip: "Use the oil grade printed in the owner's manual, and change the oil filter with the oil.",
    tipParts: ["engine-oil", "oil-filters"],
  },
  {
    slug: "accessories-car-care",
    name: "Accessories & Car Care",
    about: "Covers, cleaning products, electronics and safety items for everyday use.",
    pin: [600, 84], anchor: [600, 150],
    parts: {
      "car-covers": "carCover", "car-care-cleaning": "careSpray", "car-perfumes": "perfume", "mobile-holders-chargers": "phoneHolder",
      "audio-infotainment": "stereo", "dash-cams-parking-sensors": "dashCam", "roof-carriers": "roofCarrier", "safety-emergency": "triangle",
    },
    tip: "A warning triangle and a first-aid kit are worth keeping in every car.",
    tipParts: ["safety-emergency"],
  },
  {
    slug: "tools-garage-equipment",
    name: "Tools & Garage Equipment",
    about: "Hand tools, jacks, inflators and diagnostic tools for home garages and workshops.",
    pin: [900, 120], anchor: [878, 282],
    parts: {
      "hand-tools-tool-kits": "spanner", "jacks-stands": "jack", "tyre-inflators": "inflator", "jump-starters-cables": "jumpCables",
      "diagnostic-scanners": "scanner", "towing-recovery": "towRope", "workshop-consumables": "consumables",
    },
    tip: "Always support the car on stands before working under it. A jack alone is not enough.",
    tipParts: ["jacks-stands"],
  },
  {
    slug: "ev-hybrid",
    name: "EV & Hybrid",
    about: "Chargers, high-voltage parts and fluids for electric and hybrid cars.",
    pin: [585, 478], anchor: [585, 354],
    parts: {
      "ev-chargers-cables": "evCharger", "hv-battery-components": "hvBattery", "electric-motors-controllers": "eMotor",
      "dc-dc-converters-inverters": "inverter", "ev-coolant-fluids": "evCoolant",
    },
    tip: "High-voltage parts must be fitted by a trained technician. Check the connector type before buying a charger.",
    tipParts: ["ev-chargers-cables"],
  },
];

const BY_SLUG = new Map(PART_SHEETS.map((s) => [s.slug, s]));
const BY_PART = new Map<string, PartSheet>();
for (const sheet of PART_SHEETS) for (const part of Object.keys(sheet.parts)) BY_PART.set(part, sheet);

/** The sheet of a top-level category, if it has one. */
export function sheetOf(slug: string | null | undefined): PartSheet | undefined {
  return slug ? BY_SLUG.get(slug) : undefined;
}
/** The sheet a part type (child category) is drawn on. */
export function sheetOfPart(partSlug: string | null | undefined): PartSheet | undefined {
  return partSlug ? BY_PART.get(partSlug) : undefined;
}
/** The sheet for any category slug: the group itself, or the group of a part type. */
export function sheetFor(slug: string | null | undefined): { sheet: PartSheet; part: string | null } | null {
  const own = sheetOf(slug);
  if (own) return { sheet: own, part: null };
  const parent = sheetOfPart(slug);
  return parent && slug ? { sheet: parent, part: slug } : null;
}
/** The drawing name for a part type; unknown part types get a plain box. */
export function glyphOf(partSlug: string): string {
  return BY_PART.get(partSlug)?.parts[partSlug] ?? "";
}
/** The number shown on the car map and in lists (1-based). */
export function sheetNumber(slug: string): number {
  return PART_SHEETS.findIndex((s) => s.slug === slug) + 1;
}
export function sheetLink(slug: string, part?: string | null): string {
  return `/parts/${slug}${part ? `?part=${part}` : ""}`;
}
