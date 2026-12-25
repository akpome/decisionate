// Canadian IANA reference locations (zone.tab), provincial and territorial capitals,
// all 2021 Statistics Canada metropolitan-area centres, and major municipalities.
// Cities sharing rules store the same regional IANA ID; regional exceptions keep
// their own IDs. The first city in each entry is the reference city.
// Reference sources: https://data.iana.org/time-zones/tzdb/zone.tab
// and NRC Canada, Time zones and daylight saving time (2026-12-11).
type CanadaLocation = {
  zone: string
  fallback?: string
  name: string
  cities: [province: string, names: string[]][]
}

export const canadianLocations: CanadaLocation[] = [
  { zone: "America/St_Johns", name: "Newfoundland Time", cities: [
    ["NL", ["St. John's", "Mount Pearl", "Conception Bay South", "Corner Brook", "Gander", "Grand Falls-Windsor", "L'Anse-au-Clair"]],
  ] },
  { zone: "America/Halifax", name: "Atlantic Time (AST/ADT)", cities: [
    ["NS", ["Halifax", "Dartmouth", "Truro", "New Glasgow", "Amherst", "Yarmouth", "Kentville"]],
    ["PE", ["Charlottetown", "Summerside"]],
  ] },
  { zone: "America/Glace_Bay", name: "Atlantic Time", cities: [["NS", ["Glace Bay", "Sydney", "Cape Breton"]]] },
  { zone: "America/Moncton", name: "Atlantic Time", cities: [
    ["NB", ["Moncton", "Dieppe", "Riverview", "Saint John", "Fredericton", "Miramichi", "Bathurst", "Edmundston", "Campbellton", "Woodstock"]],
  ] },
  { zone: "America/Goose_Bay", name: "Atlantic Time", cities: [["NL", ["Happy Valley-Goose Bay", "Labrador City", "Wabush"]]] },
  { zone: "America/Blanc-Sablon", name: "Atlantic Standard Time", cities: [["QC", ["Blanc-Sablon"]]] },
  { zone: "America/Toronto", name: "Eastern Time", cities: [
    ["ON", ["Toronto", "Ottawa", "Hamilton", "London", "Windsor", "Kitchener", "Cambridge", "Waterloo", "Guelph",
      "Brantford", "Barrie", "Oshawa", "Peterborough", "Kingston", "Belleville", "Quinte West", "Greater Sudbury", "Sudbury",
      "St. Catharines", "Niagara Falls", "Welland", "Mississauga", "Brampton", "Markham", "Vaughan", "Richmond Hill",
      "Oakville", "Burlington", "Pickering", "Ajax", "Whitby", "Milton", "Sarnia", "Chatham-Kent", "Sault Ste. Marie",
      "North Bay", "Timmins", "Orillia", "Cornwall", "Stratford", "Brockville"]],
    ["QC", ["Quebec City", "Gatineau", "Saguenay", "Sherbrooke", "Trois-Rivieres", "Drummondville", "Levis", "Laval",
      "Longueuil", "Terrebonne", "Brossard", "Saint-Jean-sur-Richelieu", "Saint-Jerome", "Saint-Hyacinthe",
      "Granby", "Victoriaville", "Shawinigan", "Rimouski", "Riviere-du-Loup", "Sept-Iles", "Baie-Comeau", "Rouyn-Noranda", "Val-d'Or"]],
  ] },
  { zone: "America/Montreal", fallback: "America/Toronto", name: "Eastern Time", cities: [["QC", ["Montreal"]]] },
  { zone: "America/Thunder_Bay", fallback: "America/Toronto", name: "Eastern Time", cities: [["ON", ["Thunder Bay"]]] },
  { zone: "America/Nipigon", fallback: "America/Toronto", name: "Eastern Time", cities: [["ON", ["Nipigon"]]] },
  { zone: "America/Iqaluit", name: "Eastern Time", cities: [["NU", ["Iqaluit"]]] },
  { zone: "America/Pangnirtung", fallback: "America/Iqaluit", name: "Eastern Time", cities: [["NU", ["Pangnirtung"]]] },
  { zone: "America/Atikokan", name: "Eastern Standard Time", cities: [["ON", ["Atikokan"]]] },
  { zone: "America/Coral_Harbour", fallback: "America/Atikokan", name: "Eastern Standard Time", cities: [["NU", ["Coral Harbour"]]] },
  { zone: "America/Winnipeg", name: "Manitoba Standard Time", cities: [
    ["MB", ["Winnipeg", "Brandon", "Steinbach", "Winkler", "Morden", "Portage la Prairie", "Thompson", "Selkirk", "Dauphin", "Flin Flon"]],
  ] },
  { zone: "America/Winnipeg", name: "Eastern Standard Time", cities: [
    ["ON", ["Kenora", "Dryden", "Fort Frances", "Sioux Lookout"]],
  ] },
  { zone: "America/Rainy_River", fallback: "America/Winnipeg", name: "Eastern Standard Time", cities: [["ON", ["Rainy River"]]] },
  { zone: "America/Resolute", name: "Central Time", cities: [["NU", ["Resolute"]]] },
  { zone: "America/Rankin_Inlet", name: "Central Time", cities: [["NU", ["Rankin Inlet", "Baker Lake", "Arviat"]]] },
  { zone: "America/Regina", name: "Central Standard Time", cities: [
    ["SK", ["Regina", "Saskatoon", "Prince Albert", "Moose Jaw", "Yorkton", "North Battleford", "Estevan", "Weyburn", "Melfort", "Humboldt"]],
  ] },
  { zone: "America/Swift_Current", name: "Central Standard Time", cities: [["SK", ["Swift Current"]]] },
  { zone: "America/Edmonton", name: "Alberta Time", cities: [
    ["AB", ["Edmonton", "Calgary", "Red Deer", "Lethbridge", "Medicine Hat", "Grande Prairie", "Fort McMurray",
      "Airdrie", "St. Albert", "Spruce Grove", "Leduc", "Fort Saskatchewan", "Camrose", "Wetaskiwin", "Brooks", "Cold Lake", "Lloydminster"]],
    ["SK", ["Lloydminster"]],
  ] },
  { zone: "America/Edmonton", name: "Mountain Time (Alberta rules)", cities: [
    ["BC", ["Golden", "Invermere", "Fernie", "Cranbrook"]],
  ] },
  { zone: "America/Yellowknife", fallback: "America/Edmonton", name: "Northwest Territories Time", cities: [["NT", ["Yellowknife", "Hay River", "Fort Smith"]]] },
  { zone: "America/Cambridge_Bay", name: "Mountain Time", cities: [["NU", ["Cambridge Bay", "Kugluktuk"]]] },
  { zone: "America/Inuvik", name: "Northwest Territories Time", cities: [["NT", ["Inuvik", "Norman Wells", "Fort Simpson", "Tuktoyaktuk"]]] },
  { zone: "America/Vancouver", name: "Pacific Time", cities: [
    ["BC", ["Vancouver", "Victoria", "Surrey", "Burnaby", "Richmond", "Coquitlam", "Abbotsford", "Chilliwack", "Mission",
      "Kelowna", "Kamloops", "Nanaimo", "Delta", "Langley", "Maple Ridge", "New Westminster", "North Vancouver",
      "West Vancouver", "Port Coquitlam", "Port Moody", "White Rock", "Prince George", "Vernon", "Penticton",
      "Campbell River", "Courtenay", "Duncan", "Port Alberni", "Squamish", "Whistler", "Salmon Arm", "Revelstoke",
      "Williams Lake", "Quesnel", "Terrace", "Prince Rupert", "Nelson", "Castlegar", "Trail"]],
  ] },
  { zone: "America/Creston", name: "Mountain Standard Time", cities: [["BC", ["Creston"]]] },
  { zone: "America/Dawson_Creek", name: "Mountain Standard Time", cities: [["BC", ["Dawson Creek", "Fort St. John", "Chetwynd", "Tumbler Ridge"]]] },
  { zone: "America/Fort_Nelson", name: "Mountain Standard Time", cities: [["BC", ["Fort Nelson"]]] },
  { zone: "America/Whitehorse", name: "Yukon Standard Time", cities: [["YT", ["Whitehorse", "Watson Lake"]]] },
  { zone: "America/Dawson", name: "Yukon Standard Time", cities: [["YT", ["Dawson City"]]] },
]
