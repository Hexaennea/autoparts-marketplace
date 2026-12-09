// Part categories and part brands for the Indian market. Loaded by services/master_data.ts, which
// only ever adds what is missing: existing categories and brands (and their order, if an admin has
// changed it) are left alone.

/** [group, icon, part types]. The first ten groups and their first part types are the original set. */
export const INDIA_CATEGORIES: [string, string, string[]][] = [
  ["Brakes", "brake", ["Brake Pads", "Brake Discs", "Brake Shoes", "Brake Fluid", "Brake Drums", "Brake Calipers", "Brake Master Cylinders", "Wheel Cylinders", "Brake Hoses & Pipes", "Brake Boosters", "Handbrake Cables", "ABS Sensors & Units"]],
  ["Filters", "filter", ["Oil Filters", "Air Filters", "Cabin Filters", "Fuel Filters", "Transmission Filters", "Filter Service Kits"]],
  ["Engine", "engine", ["Spark Plugs", "Timing Belts", "Gaskets", "Engine Mounts", "Glow Plugs", "Timing Chains & Kits", "Drive Belts", "Belt Tensioners & Pulleys", "Head Gaskets", "Oil Seals", "Pistons & Rings", "Engine Bearings", "Valves & Valve Train", "Cylinder Heads", "Oil Pumps", "Oil Sumps", "Turbochargers", "EGR Valves", "Engine Overhaul Kits"]],
  ["Fuel System", "fuel", ["Fuel Pumps", "Fuel Injectors", "Fuel Tanks & Caps", "Fuel Hoses & Pipes", "Throttle Bodies", "Carburettors", "Fuel Pressure Regulators", "CNG & LPG Kit Parts"]],
  ["Exhaust & Emission", "exhaust", ["Silencers & Mufflers", "Exhaust Pipes", "Catalytic Converters", "Diesel Particulate Filters", "Exhaust Gaskets & Mounts", "Oxygen Sensors"]],
  ["Suspension & Steering", "suspension", ["Shock Absorbers", "Control Arms", "Tie Rod Ends", "Link Rods", "Struts & Strut Mounts", "Coil Springs", "Leaf Springs", "Ball Joints", "Suspension Bushes", "Stabiliser Bars & Bushes", "Steering Racks", "Power Steering Pumps", "Steering Columns & Shafts"]],
  ["Wheels & Tyres", "wheel", ["Wheel Bearings & Hubs", "Tyres", "Alloy Wheels", "Steel Wheels", "Wheel Caps & Covers", "Wheel Nuts & Bolts", "Tubes & Valves"]],
  ["Clutch & Transmission", "clutch", ["Clutch Kits", "Clutch Cables", "Clutch Plates", "Pressure Plates", "Release Bearings", "Clutch Master & Slave Cylinders", "Flywheels", "Gearbox Parts", "Gear Cables & Linkages", "Drive Shafts & CV Joints", "CV Boots", "Propeller Shafts", "Differential Parts"]],
  ["Electricals", "electrical", ["Batteries", "Alternators", "Starter Motors", "Sensors", "Ignition Coils", "Horns", "Fuses & Relays", "Switches", "Wiring Harnesses & Connectors", "Power Window Motors & Regulators", "Wiper Motors", "ECUs & Control Modules", "Keys, Remotes & Locks", "Instrument Clusters"]],
  ["Lighting", "lighting", ["Headlights", "Tail Lights", "Bulbs", "Fog Lamps", "Indicators & Side Markers", "DRLs & LED Lights", "Number Plate Lights", "Interior Lights"]],
  ["Cooling", "cooling", ["Radiators", "Water Pumps", "Thermostats", "Coolant", "Radiator Fans", "Radiator Hoses", "Radiator Caps", "Expansion Tanks", "Intercoolers"]],
  ["AC & Heating", "ac", ["AC Compressors", "AC Condensers", "Evaporators (Cooling Coils)", "Blower Motors", "Expansion Valves", "AC Hoses & Pipes", "Heater Cores", "AC Gas & Compressor Oil"]],
  ["Body & Exterior", "body", ["Mirrors", "Wiper Blades", "Bumpers", "Bonnets", "Fenders", "Doors & Door Parts", "Door Handles", "Grilles", "Windshields & Glass", "Mud Flaps", "Body Mouldings & Cladding", "Weather Strips", "Emblems & Badges", "Boot & Bonnet Struts", "Washer Tanks & Pumps"]],
  ["Interior", "interior", ["Seat Covers", "Floor Mats", "Steering Wheels & Covers", "Dashboard Parts", "Door Trims", "Seat Belts", "Gear Knobs", "Pedals & Pads", "Sun Visors & Shades", "Interior Handles & Switch Panels"]],
  ["Oils & Fluids", "oil", ["Engine Oil", "Gear Oil", "Automatic Transmission Fluid", "Power Steering Fluid", "Grease", "AdBlue (DEF)", "Additives & Cleaners", "Windshield Washer Fluid"]],
  ["Accessories & Car Care", "accessory", ["Car Covers", "Car Care & Cleaning", "Car Perfumes", "Mobile Holders & Chargers", "Audio & Infotainment", "Dash Cams & Parking Sensors", "Roof Carriers", "Safety & Emergency"]],
  ["Tools & Garage Equipment", "tool", ["Hand Tools & Tool Kits", "Jacks & Stands", "Tyre Inflators", "Jump Starters & Cables", "Diagnostic Scanners", "Towing & Recovery", "Workshop Consumables"]],
  ["EV & Hybrid", "ev", ["EV Chargers & Cables", "HV Battery Components", "Electric Motors & Controllers", "DC-DC Converters & Inverters", "EV Coolant & Fluids"]],
];

/** Genuine-parts brands of the vehicle makers (is_oem). */
export const INDIA_OEM_BRANDS: string[] = [
  "Maruti Suzuki Genuine Parts", "Hyundai Mobis", "Tata Motors Genuine Parts", "Mahindra Genuine Spares", "Toyota Genuine Parts",
  "Honda Genuine Parts", "Kia Genuine Parts", "Renault Genuine Parts", "Nissan Genuine Parts", "Volkswagen Genuine Parts",
  "Skoda Genuine Parts", "MG Genuine Parts", "Citroen Genuine Parts", "Mopar (Jeep & Fiat)", "Ford Genuine Parts", "Motorcraft",
  "Chevrolet Genuine Parts", "ACDelco", "Mitsubishi Genuine Parts", "Isuzu Genuine Parts", "Force Motors Genuine Parts",
  "Hindustan Motors Genuine Parts", "BYD Genuine Parts", "Mercedes-Benz Genuine Parts", "BMW Genuine Parts", "Audi Genuine Parts",
  "Volvo Genuine Parts", "Jaguar Land Rover Genuine Parts", "Lexus Genuine Parts", "MINI Genuine Parts", "Porsche Genuine Parts",
];

/** Aftermarket and component brands sold in India. */
export const INDIA_AFTERMARKET_BRANDS: string[] = [
  // multi-line component makers
  "Bosch", "Denso", "Valeo", "Mahle", "Hella", "Delphi", "Magneti Marelli", "ZF", "Schaeffler", "Mando", "Hitachi", "Mitsubishi Electric",
  "Uno Minda", "Minda", "Spark Minda", "Lumax", "Lucas TVS", "Varroc", "Pricol", "Rane", "Sundaram", "Talbros", "Banco", "Subros",
  // brakes
  "Brembo", "TVS Girling", "Brakes India", "ATE", "TRW", "Ferodo", "Textar", "Roulunds", "Allied Nippon", "Hi-Q", "ASK", "Masu", "Makino", "Nisshinbo",
  // filters
  "Mann-Filter", "Purolator", "Fleetguard", "Elofic", "Zip", "Sofima", "UFI", "Wix", "Knecht", "Hengst", "K&N",
  // engine, belts and bearings
  "NGK", "Champion", "Goetze", "Federal-Mogul", "Shriram Pistons", "India Pistons", "Menon Pistons", "Victor Reinz", "Elring", "Gates",
  "Contitech", "Fenner", "Dayco", "INA", "FAG", "SKF", "NBC", "NTN", "Timken", "NRB", "Koyo", "Garrett", "BorgWarner",
  // suspension and steering
  "Monroe", "Gabriel", "KYB", "Bilstein", "Sachs", "Munjal Showa", "Endurance", "Tenneco", "555 (Sankei)", "CTR", "Moog", "Lemforder",
  "Febi Bilstein", "Meyle", "JTEKT",
  // clutch and transmission
  "LuK", "Exedy", "Clutch Auto", "Raicam", "GKN",
  // electricals, batteries and lighting
  "Exide", "Amaron", "SF Sonic", "Tata Green", "Livguard", "Luminous", "Okaya", "SEG Automotive", "Comstar", "Roots", "Philips", "Osram",
  "Neolite", "Fiem", "Depo", "TYC",
  // cooling and air conditioning
  "Sanden", "Behr", "Nissens", "Tata Toyo", "Hanon", "Pranav Vikas",
  // oils, fluids and car care
  "Castrol", "Mobil", "Shell", "Servo", "HP Lubricants", "MAK", "Gulf", "Motul", "Valvoline", "TotalEnergies", "Veedol", "Liqui Moly",
  "Idemitsu", "Petronas", "Elf", "3M", "Waxpol", "Turtle Wax", "Meguiar's", "Jopasu", "Abro", "STP", "WD-40", "Formula 1",
  // wipers and glass
  "Syndicate", "Michelin", "Saint-Gobain Sekurit", "AIS (Asahi India Glass)", "Fuyao",
  // tyres and wheels
  "MRF", "Apollo", "CEAT", "JK Tyre", "Bridgestone", "Goodyear", "Yokohama", "Continental", "Pirelli", "Hankook", "Kumho", "Maxxis", "Falken", "BKT",
  // accessories and tools
  "Blaupunkt", "Pioneer", "Sony", "JBL", "Kenwood", "Autoform", "Elegant", "Qubo", "70mai", "Stanley", "Taparia",
];

/** The genuine-parts brand for each vehicle make (used by the demo data and to group brands). */
export const INDIA_MAKE_OEM: Record<string, string> = {
  "Maruti Suzuki": "Maruti Suzuki Genuine Parts", Hyundai: "Hyundai Mobis", Tata: "Tata Motors Genuine Parts",
  Mahindra: "Mahindra Genuine Spares", Toyota: "Toyota Genuine Parts", Honda: "Honda Genuine Parts", Kia: "Kia Genuine Parts",
  Renault: "Renault Genuine Parts", Nissan: "Nissan Genuine Parts", Datsun: "Nissan Genuine Parts", Volkswagen: "Volkswagen Genuine Parts",
  Skoda: "Skoda Genuine Parts", MG: "MG Genuine Parts", Citroen: "Citroen Genuine Parts", Jeep: "Mopar (Jeep & Fiat)",
  Fiat: "Mopar (Jeep & Fiat)", Ford: "Ford Genuine Parts", Chevrolet: "Chevrolet Genuine Parts", Mitsubishi: "Mitsubishi Genuine Parts",
  Isuzu: "Isuzu Genuine Parts", "Force Motors": "Force Motors Genuine Parts", "Hindustan Motors": "Hindustan Motors Genuine Parts",
  BYD: "BYD Genuine Parts", "Mercedes-Benz": "Mercedes-Benz Genuine Parts", BMW: "BMW Genuine Parts", Audi: "Audi Genuine Parts",
  Volvo: "Volvo Genuine Parts", Jaguar: "Jaguar Land Rover Genuine Parts", "Land Rover": "Jaguar Land Rover Genuine Parts",
  Lexus: "Lexus Genuine Parts", Mini: "MINI Genuine Parts", Porsche: "Porsche Genuine Parts",
};
