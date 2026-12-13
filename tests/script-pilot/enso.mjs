// Roadmap 121, topic 2 (complex statement): the strong 2026/27 El Niño. Probabilities,
// indices and "likely, not guaranteed" impacts. Sources fetched on 13.12.2026.
const CPC = { publisher: 'NOAA Climate Prediction Center', url: 'https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml', locator: 'ENSO Diagnostic Discussion, 10 December 2026', kind: 'primary' };
const NOS = { publisher: 'NOAA National Ocean Service', url: 'https://oceanservice.noaa.gov/facts/ninonina.html', kind: 'primary' };

export const facts = [
  ['e1', 'On 10 December 2026 NOAA’s Climate Prediction Center kept an El Niño Advisory: a strong-to-very strong El Niño is likely through January–March 2027, with a greater than 81% chance.', CPC, '81%'],
  ['e2', 'During November the easternmost Niño-3 and Niño-1+2 indices rose to +3.6 °C and +5.0 °C; the Niño-3.4 index was +2.3 °C, a slight decrease.', CPC, '+2.3 °C'],
  ['e3', 'The equatorial subsurface temperature index remained significantly above average because of a deeper-than-average thermocline in the eastern Pacific.', CPC],
  ['e4', 'Westerly low-level wind anomalies extended from the central to the eastern equatorial Pacific; convection and rainfall stayed elevated there, while conditions over Indonesia were suppressed.', CPC],
  ['e5', 'The models indicate a very strong El Niño will likely peak in the next month or two before weakening through the Northern Hemisphere spring.', CPC],
  ['e6', 'The chance of a historic event reaching or exceeding +2.5 °C in RONI has decreased to 1 in 4 for November–January.', CPC, '1 in 4'],
  ['e7', 'The current El Niño already rivals the strongest events and is on track to remain historically intense.', CPC],
  ['e8', 'With a stronger El Niño the chances of El Niño-like impacts are higher, though not guaranteed.', CPC],
  ['n1', 'In normal conditions trade winds blow west along the equator, taking warm water towards Asia; cold water rises from the depths (upwelling) to replace it.', NOS],
  ['n2', 'During El Niño the trade winds weaken and warm water is pushed back east, toward the west coast of the Americas.', NOS],
  ['n3', 'El Niño and La Niña episodes typically last nine to 12 months and occur every two to seven years on average, not on a regular schedule.', NOS],
  ['n4', 'El Niño means Little Boy in Spanish; South American fishermen noticed unusually warm Pacific water in the 1600s and called it El Niño de Navidad, because it typically peaks around December.', NOS],
  ['n7', 'Scientists call El Niño and La Niña together the El Niño-Southern Oscillation (ENSO) cycle.', NOS],
  ['n5', 'During El Niño the Pacific jet stream moves south: the northern U.S. and Canada tend to be drier and warmer, the U.S. Gulf Coast and Southeast wetter, with more flooding.', NOS],
  ['n6', 'During El Niño upwelling weakens or stops; without nutrients from the deep there are fewer phytoplankton off the coast, which affects fish and everything that eats fish.', NOS],
];
export const uncertainties = [
  ['u1', 'Whether this El Niño will reach a historic +2.5 °C is uncertain.'],
  ['u2', 'Which regions will actually see El Niño-like impacts this winter is not guaranteed.'],
];

export const topic = { key: 'pilot-enso', title: 'The Pacific’s Fever: a Very Strong El Niño', places: ['Equatorial Pacific'] };
export const situation = 'A strong-to-very strong El Niño is near its peak in December 2026.';
export const visualIdeas = [
  ['map', 'Sea surface temperature anomalies along the equatorial Pacific (Niño regions)', 'e2'],
  ['chart', 'Probability bars for El Niño strength through March 2027', 'e1'],
  ['dataset', 'Subsurface temperature cross-section showing the deep thermocline', 'e3'],
];

export const chapters = [
  ['hook', 'A fever in the Pacific', 'The equatorial Pacific is running a fever that rivals the strongest on record.', ['e7', 'e2']],
  ['context', 'Normal, and broken', 'Trade winds and upwelling normally keep the eastern Pacific cool.', ['n1', 'n4', 'n3']],
  ['event', 'December 2026', 'The measurements show a mature, very strong El Niño near its peak.', ['e1', 'e3', 'e4', 'e5', 'e6']],
  ['science', 'How the ocean and air change together', 'Weaker trade winds let warm water slosh east.', ['n2', 'n7']],
  ['consequences', 'What it may bring', 'Impacts are more likely, not guaranteed.', ['n5', 'n6', 'e8', 'u1', 'u2']],
  ['conclusion', 'Odds, not certainties', 'El Niño loads the dice; it does not decide every outcome.', []],
];

export const narration = {
  hook: [
    ['Along the equator, the Pacific Ocean is running a fever. In November, the sea off South America averaged five degrees Celsius above normal.', ['e2']],
    ['Scientists at NOAA say this El Niño already rivals the strongest ever recorded, and it is on track to remain historically intense.', ['e7']],
  ],
  context: [
    ['In a normal year, trade winds blow west along the equator. They push warm surface water towards Asia, and cold water rises from the depths to replace it. Scientists call it upwelling.', ['n1']],
    ['Every two to seven years, that pattern breaks. An episode usually lasts nine to 12 months, but it never keeps a regular schedule.', ['n3']],
    ['Fishermen in South America noticed the warm water centuries ago, in the 1600s. They called it El Niño de Navidad, because it usually peaks around December. El Niño means little boy in Spanish.', ['n4']],
  ],
  event: [
    ['In December 2026, NOAA’s Climate Prediction Center kept its El Niño Advisory in place.', ['e1']],
    ['In November, the easternmost regions of the Pacific climbed to 3.6 and 5.0 degrees above average. The central index eased slightly, to 2.3 degrees.', ['e2']],
    ['Below the surface, the warm layer stays unusually thick, because the boundary to the cold deep water sits deeper than normal in the east.', ['e3']],
    ['The winds have changed too. Along the equator they blow far more from the west than usual, rain clouds gather over the central and eastern Pacific, and Indonesia stays drier than usual.', ['e4']],
    ['The forecast: a strong to very strong El Niño is likely through March 2027. The chance is greater than 81 percent.', ['e1']],
    ['The models expect it to peak in the next month or two and then weaken through the spring. The chance that it reaches a historic level of 2.5 degrees has dropped to 1 in 4. Whether it will get there is uncertain.', ['e5', 'e6', 'u1']],
  ],
  science: [
    ['Why does the ocean warm like this? During El Niño, the trade winds weaken. The warm water they had piled up in the west sloshes back east, towards the Americas.', ['n2']],
    ['Ocean and air change together. Scientists call the whole cycle, El Niño and its cold opposite La Niña, the El Niño-Southern Oscillation: ENSO.', ['n7']],
  ],
  consequences: [
    ['The effects reach far beyond the Pacific. During El Niño, the Pacific jet stream shifts south.', ['n5']],
    ['The northern United States and Canada tend to be warmer and drier. The Gulf Coast and the Southeast tend to be wetter, with more flooding.', ['n5']],
    ['At sea, upwelling weakens or stops. Fewer nutrients rise from the deep, there is less phytoplankton, and fish and everything that eats fish feel it.', ['n6']],
    ['But a stronger El Niño only makes these impacts more likely. It does not guarantee them, and it is not yet known which regions will actually see them this winter.', ['e8', 'u2']],
  ],
  conclusion: [
    ['El Niño does not decide the weather everywhere. It changes the odds.', []],
    ['This winter, the Pacific is loading the dice. Watching the ocean tells us which way they may fall.', []],
  ],
};

export const media = 'Medium: NASA/NOAA SST anomaly maps and own charts work; impact footage (floods, fisheries) must be cleared case by case and must not suggest that a specific event was caused by this El Niño.';
