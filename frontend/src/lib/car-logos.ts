// Car maker logos from the free, open car-logos-dataset (github.com/filippofilip95/car-logos-dataset),
// served by the jsDelivr CDN at a pinned version. No API key. The logos are the car makers'
// trademarks: shown only to say which cars our parts fit, never altered.
//
// A make's logo is found by its name: "Maruti Suzuki" -> maruti-suzuki -> (alias) suzuki. Makes
// with no logo in the set get null, and the page shows the name instead.

const BASE = "https://cdn.jsdelivr.net/gh/filippofilip95/car-logos-dataset@v2.8.0/logos/thumb";

/** Every logo in the set (435 makers), by its file name. */
const SLUGS = new Set(`
  9ff abadal abarth abbott-detroit abt ac acura aion aito aiways aixam alfa-romeo alpina alpine
  alta alvis amc ankai apollo arash arcfox aria ariel aro arrinera arrival artega ascari askam
  aspark aston-martin atalanta ats auburn audi audi-sport aurus austin autobacs autobianchi avatr
  axon bac baic-motor baojun beiben bentley berkeley berliet bertone bestune bharatbenz bitter
  bizzarrini bmw bmw-m borgward bowler brabus brammo brilliance bristol brockway brooke bufori
  bugatti buick byd byton cadillac camc canoo caparo carlsson caterham changan changfeng chery
  chevrolet chevrolet-corvette chrysler cisitalia citroen cizeta cole corre-la-licorne cupra
  czinger dacia daewoo daf daihatsu daimler dallara dartz datsun david-brown dayun de-tomaso
  deepal delage denza desoto detroit-electric devalliet devel-sixteen diatto dina dkw dmc dodge
  dodge-viper dongfeng donkervoort drako ds duesenberg eagle edag edsel eicher elemental elfin
  elva englon erf eterniti exeed facel-vega fangchengbao faraday-future faw faw-jiefang ferrari
  fiat fioravanti fisker foden force-motors ford ford-mustang foton fpv franklin freightliner fso
  gac-group galaxy gardner-douglas gaz geely general-motors genesis geo geometry gilbern gillet
  ginetta gma gmc golden-dragon gonow great-wall grinnall gumpert hafei haima haval hawtai
  hennessey higer hillman hindustan-motors hino hiphi hispano-suiza hofele holden hommell honda
  hongqi hongyan horch hsv hudson hummer hupmobile hyundai ic-bus icar ih ikco im ineos infiniti
  inkas innocenti intermeccanica international irizar isdera iso isotta-fraschini isuzu
  italdesign iveco jac jaecoo jaguar jawa jba-motors jeep jensen jetour jetta jmc kaiser kaiyi
  kamaz karlmann-king karma keating kenworth kgm kia king-long koenigsegg kraz ktm lada lagonda
  lamborghini lancia land-rover landwind laraki leapmotor levc lexus leyland li-auto lifan ligier
  lincoln lister livan lloyd lobini lordstown lotus lucid luxeed luxgen lynk-and-co mack maextro
  mahindra man mansory marcos marlin maserati mastretta maxus maybach maz mazda mazzanti mclaren
  melkus mercedes-amg mercedes-benz mercury merkur mev mg mhero microcar mini mitsubishi mitsuoka
  mk morgan morris mosler navistar nevs nikola nio nissan nissan-gt-r nissan-nismo noble
  oldsmobile oltcit omoda onvo opel ora osca oshkosh paccar packard pagani panhard panoz pegaso
  perodua peterbilt peugeot pgo pierce-arrow pininfarina plymouth polestar pontiac porsche praga
  premier prodrive proton puritalia qoros radical ram rambler ranz renault renault-samsung
  rezvani riley rimac rinspeed rising rivian roewe rolls-royce ronart rossion rover rox ruf saab
  saic-motor saipa saleen sany saturn scania scg scion scout seat setra sev shacman simca singer
  singulato sinotruk sisu sitrak skoda smart soueast spania-gta spirra spyker ssangyong ssc
  stelato sterling studebaker stutz subaru suffolk suzuki talbot tank tata tatra tauro techart
  tesla toyota toyota-alphard toyota-century toyota-crown tramontana trion triumph troller
  trumpchi tucker tvr uaz ud ultima vandenbrink vauxhall vector vencer venturi venucia vinfast
  vlf volkswagen volvo voyah w-motors wanderer wartburg weltmeister western-star westfield wey
  wiesmann willys-overland workhorse wuling xcmg xiaomi xpeng yangwang yulon yutong zarooq-motors
  zastava zaz zeekr zenos zenvo zhongtong zinoro zotye
`.split(/\s+/).filter(Boolean));

/** Our make names that the set files under another name. */
const ALIASES: Record<string, string> = {
  "maruti-suzuki": "suzuki", maruti: "suzuki", force: "force-motors", hindustan: "hindustan-motors",
  mercedes: "mercedes-benz", "mahindra-and-mahindra": "mahindra", "mahindra-mahindra": "mahindra",
  "tata-motors": "tata", vw: "volkswagen", "land-rover-range-rover": "land-rover", "rolls-royce-motor-cars": "rolls-royce",
};

const slugOf = (name: string) =>
  name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Logo URL for a car make, or null when the set has none. */
export function carLogoUrl(makeName: string): string | null {
  const slug = slugOf(makeName);
  const first = slug.split("-")[0] ?? "";
  for (const candidate of [ALIASES[slug], slug, ALIASES[first], first]) {
    if (candidate && SLUGS.has(candidate)) return `${BASE}/${candidate}.png`;
  }
  return null;
}

/** Origin the logos come from (allowed in the server's Content-Security-Policy img-src). */
export const CAR_LOGO_ORIGIN = "https://cdn.jsdelivr.net";
