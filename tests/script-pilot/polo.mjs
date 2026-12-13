// Roadmap 121, topic 1 (data-rich): Hurricane Polo and the 2026 Pacific season.
// Facts are the ones checked word for word for the accepted 063 film (docs/film/
// hurricanes-9min-script-v1.md and -v2.md, "Aussagen und Belege"); the narration is the
// operator-approved V2 text, split into segments with the claims each one rests on.
const EO = { publisher: 'NASA Earth Observatory', url: 'https://science.nasa.gov/earth/earth-observatory/explosive-intensification-for-hurricane-polo/', kind: 'primary' };
const WRAP = { publisher: 'NOAA', url: 'https://www.noaa.gov/news-release/hurricane-season-wrap-up-el-nino-fueled-record-number-of-pacific-storms-but-calmed-atlantic', kind: 'primary' };
const NOS = { publisher: 'NOAA National Ocean Service', url: 'https://oceanservice.noaa.gov/facts/how-hurricanes-form.html', kind: 'primary' };
const JET = { publisher: 'NOAA JetStream', url: 'https://www.noaa.gov/jetstream/tropical/tropical-cyclone-introduction', kind: 'primary' };
const AOML = { publisher: 'NOAA AOML', url: 'https://www.aoml.noaa.gov/phod/trinanes/HHP/', kind: 'primary' };
const AOMLM = { publisher: 'NOAA AOML', url: 'https://www.aoml.noaa.gov/hurricane-modeling-prediction/', kind: 'primary' };
const FC = { publisher: 'NOAA', url: 'https://www.noaa.gov/explainers/hurricane-forecasting', kind: 'primary' };
const GFDL = { publisher: 'NOAA GFDL', url: 'https://www.gfdl.noaa.gov/global-warming-and-hurricanes/', kind: 'primary' };
const SVS = { publisher: 'NASA SVS', url: 'https://svs.gsfc.nasa.gov/5681/', kind: 'primary' };

export const facts = [
  ['p1', 'Polo began as a tropical disturbance off the Pacific coast of Mexico in September 2026.', EO],
  ['p2', 'Polo’s maximum sustained winds increased by 90 knots in 24 hours.', EO, '90 knots'],
  ['p3', 'On September 22 Polo was a Category 5 hurricane; Hurricane Hunters estimated winds of nearly 180 miles per hour.', EO, '180 mph'],
  ['p4', 'The National Hurricane Center called the intensification "truly remarkable".', EO],
  ['p5', 'Hurricane Polo made landfall in Baja California.', SVS],
  ['h1', 'Warm ocean air rises into the storm, forming low pressure underneath; air flows in, rises, cools and its water condenses, releasing heat.', NOS],
  ['h2', 'Many hurricanes begin as a tropical wave, a low pressure area that moves through the moisture-rich tropics.', NOS],
  ['h3', 'The Coriolis force causes the cyclone to spin; a storm becomes a hurricane at 74 miles per hour.', JET, '74 mph'],
  ['h4', 'Hurricane winds release about half the world’s power-generating capacity; cloud and rain formation releases about 400 times more.', NOS],
  ['o1', 'Sea surface temperatures need to be at least 80°F (27°C) for a tropical cyclone to form.', JET, '27 °C'],
  ['o2', 'Under Polo the sea surface was as warm as 32 °C, 2 to 3 degrees warmer than usual for the season.', EO, '32 °C'],
  ['o3', 'Hurricanes cool the ocean beneath them by mixing up cooler water; the heat stored down to the 26 °C isotherm (tropical cyclone heat potential) matters, and warm eddies favour rapid intensification when the atmosphere allows it.', AOML, '26 °C'],
  ['o4', 'Warm water deeper in the column has likely contributed to Polo’s staying power.', EO],
  ['s1', 'The 2026 El Niño event is among the strongest on record.', WRAP],
  ['s2', '2026 was the most active hurricane season on record in the central and eastern Pacific.', WRAP],
  ['s3', 'Genevieve, Lowell and Polo all rapidly intensified into Category 5 hurricanes.', WRAP],
  ['s4', 'Polo had the second-lowest observed pressure in the eastern Pacific on record, behind Hurricane Patricia in 2015.', WRAP],
  ['s5', 'Accumulated cyclone energy reached 359 in 2026, above the previous record of 318 from 2018.', WRAP],
  ['s6', 'The Atlantic produced 10 named storms and 1 hurricane; an average season has 14 named storms and 7 hurricanes.', WRAP],
  ['f1', 'Two WP-3D Orion aircraft fly into storms; a jet cruises 45,000 feet above and around a storm.', FC, '45,000 feet'],
  ['f2', 'NOAA and Air Force Hurricane Hunters flew 196 missions in 2024.', FC, '196 missions'],
  ['f3', 'Hurricane Hunter data has helped improve track forecasts by about 20 percent in recent years.', FC, '20 percent'],
  ['f4', 'Rapid intensification is the largest source of error in intensity forecasts.', AOMLM],
  ['c1', 'Models project hurricane intensities to increase by 1 to 10 percent for 2 degrees Celsius of global warming, with a larger share reaching Category 4 and 5.', GFDL],
  ['c2', 'Rainfall rates near the storm are projected to increase by about 14 percent.', GFDL, '14 percent'],
  ['c3', 'The total number of tropical cyclones is projected to decrease or stay about the same.', GFDL],
  ['c4', 'Coastal inundation from tropical cyclones should increase with sea level rise.', GFDL],
];
export const uncertainties = [['u1', 'Why storms like Polo intensify so fast is still hard to predict.']];

export const topic = { key: 'pilot-polo', title: 'Hurricanes: Powered by the Ocean', places: ['Eastern Pacific', 'Baja California'] };
export const situation = 'Hurricane Polo exploded to Category 5 within a day during the record 2026 eastern Pacific season.';
export const visualIdeas = [
  ['footage', 'GOES infrared loop of Polo intensifying', 'p2'],
  ['map', 'Sea surface temperature anomaly 2026 vs 2025 (NASA SVS)', 's1'],
  ['chart', 'Accumulated cyclone energy 2018 vs 2026', 's5'],
  ['footage', 'Hurricane Hunter P-3 flight and dropsonde', 'f1'],
];

// Outline: one chapter per template section; the film's seven chapters map onto six sections.
export const chapters = [
  ['hook', 'Overnight', 'Polo went from ordinary to extreme in a single day.', ['p1', 'p2', 'p3', 'p4', 'p5']],
  ['context', 'The engine', 'A hurricane is a heat engine fuelled by warm, moist air.', ['h1', 'h2', 'h3', 'h4']],
  ['science', 'The fuel tank', 'What matters is how deep the warm water goes.', ['o1', 'o2', 'o3', 'o4']],
  ['event', 'The record year and the hunt', 'El Niño made 2026 a record Pacific season; forecasting intensity is still hard.', ['s1', 's2', 's3', 's4', 's5', 's6', 'f1', 'f2', 'f3', 'f4', 'u1']],
  ['consequences', 'What comes next', 'Models project stronger, wetter storms, not more storms.', ['c1', 'c2', 'c3', 'c4']],
  ['conclusion', 'What to take with you', 'The ocean powers the storm, and the ocean is changing.', []],
];

export const narration = {
  hook: [
    ['In September 2026, a tropical storm formed off the Pacific coast of Mexico. Its name was Polo. It looked like one of many storms that season.', ['p1']],
    ['Then it began to change. Within a single day, its strongest winds jumped by ninety knots. On infrared satellite images, its center bloomed into a deep red core, and an eye opened.', ['p2']],
    ['By the 22nd of September, Polo was a Category 5 hurricane. The highest category there is. That day, NOAA’s Hurricane Hunter aircraft flew into the storm. Researchers estimated its winds at nearly one hundred eighty miles per hour.', ['p3']],
    ['At the National Hurricane Center, forecasters who usually choose calm words called it “truly remarkable.” Days later, Polo reached the coast of Baja California.', ['p4', 'p5']],
    ['How does a storm do that? How does it go from ordinary to extreme in a single day? The answer is not in the sky. It is underneath it.', []],
  ],
  context: [
    ['Think of a hurricane as an engine. A giant one. Its fuel is warm, wet air from the tropical sea.', ['h1']],
    ['Many hurricanes begin as a tropical wave: an area of low pressure drifting through the moist tropics.', ['h2']],
    ['The sun heats the ocean, and water evaporates. Warm, moist air rises, and as it rises, it leaves low pressure behind. More air rushes in to fill the gap.', ['h1']],
    ['High above, the rising air cools. Its water vapour turns back into droplets and builds towers of cloud. And here is the trick: that change releases heat. The heat the sun once put into the ocean is set free again, high inside the storm.', ['h1']],
    ['It warms the air, lifts it higher, and pulls in even more moist air from below. The engine feeds itself.', ['h1']],
    ['The rotation of the Earth twists the inflow into a spin. At seventy-four miles per hour, the storm becomes a hurricane.', ['h3']],
    ['And the power is staggering. According to NOAA, the winds of a single hurricane can release about half as much energy as all the world’s power plants can generate. Its clouds and rain release hundreds of times more.', ['h4']],
  ],
  science: [
    ['All of it begins with warm water. So how warm is warm enough? The magic number is about twenty-seven degrees Celsius, eighty degrees Fahrenheit. That is why hurricanes are born in the tropics.', ['o1']],
    ['Beneath Polo, the sea was even warmer: up to thirty-two degrees Celsius, two to three degrees above normal for the time of year.', ['o2']],
    ['But there is a catch. A hurricane churns the sea beneath it. Its winds drag up cooler water from below, and that cooler water can starve the storm.', ['o3']],
    ['So what really matters is how deep the warmth goes. NOAA scientists measure the heat stored in the upper ocean, down to where the water drops below twenty-six degrees. They call it the tropical cyclone heat potential.', ['o3']],
    ['Where warm water runs deep, in giant swirling eddies for example, a storm can keep feeding without cooling its own fuel. And if the winds above leave it alone, that is where a storm can suddenly explode.', ['o3']],
    ['Scientists think deep warm water also helped Polo stay so strong for so long.', ['o4']],
  ],
  event: [
    ['In 2026, the eastern Pacific was full of fuel. The reason had a name: El Niño.', ['s1']],
    ['El Niño is a natural pattern of the climate. The surface of the central and eastern tropical Pacific grows warmer than normal. In 2026, NOAA says, it was among the strongest El Niño events on record. On this NASA map, red means warmer than usual: 2026 above, the year before below.', ['s1']],
    ['The result was historic. According to NOAA, it was the most active hurricane season on record in the central and eastern Pacific.', ['s2']],
    ['Polo was not alone. Two other storms that season, Genevieve and Lowell, also exploded into Category 5. And Polo became the most intense of them all, with the second-lowest pressure ever observed in the eastern Pacific. Only Hurricane Patricia, in 2015, went lower.', ['s3', 's4']],
    ['Scientists measure a season’s total power as accumulated cyclone energy: how strong the storms became, and how long they lasted. The old record, from 2018, was three hundred eighteen. In 2026, it reached three hundred fifty-nine.', ['s5']],
    ['On the other side of the continent, the same El Niño did the opposite. The Atlantic saw only ten named storms, and just one hurricane. An average season brings fourteen named storms and seven hurricanes.', ['s6']],
    ['One thing matters here: NOAA links this record to El Niño, not directly to global warming. Which leaves a question. If we know where the fuel is, why are storms like Polo still so hard to predict?', ['s1']],
    ['To find out, you have to go inside. Satellites watch every storm, day and night. But some measurements can only be taken from within.', []],
    ['So NOAA sends its Hurricane Hunters: aircraft built to fly straight into the storm. Two WP-3D Orion planes fly through the storm itself, while a jet cruises forty-five thousand feet above and around it.', ['f1']],
    ['In 2024 alone, NOAA and Air Force Hurricane Hunters flew one hundred ninety-six missions. They drop instruments that fall through the storm, measuring its core and its surroundings.', ['f2']],
    ['That data flows straight into NOAA’s computer models, and it has helped make hurricane track forecasts about twenty percent better. Where a storm will go, forecasters can predict better than ever.', ['f3']],
    ['How strong it will get is another matter. Rapid intensification, like Polo’s, is the largest source of error in intensity forecasts. It may stay one of the hardest problems in forecasting for years. And that question becomes more important in a warming world.', ['f4', 'u1']],
  ],
  consequences: [
    ['So what happens as the planet keeps warming? Here, scientists choose their words carefully, and so will we.', []],
    ['Climate models project that hurricanes will become more intense on average: by about one to ten percent, for two degrees of global warming. A larger share of storms is expected to reach Category 4 and 5, the strongest kinds.', ['c1']],
    ['Rainfall near the storm is projected to rise by about fourteen percent. Warmer air simply holds more water.', ['c2']],
    ['Surprisingly, the total number of storms may not increase. Many models project fewer, or about the same.', ['c3']],
    ['And then there is the sea itself. As sea level rises, the same storm can push water higher onto the coast. All else equal, coastal flooding from hurricanes will increase.', ['c4']],
  ],
  conclusion: [
    ['Polo is a reminder of how fast things can change. A hurricane is not random. It is the ocean’s heat, turned into wind and rain.', []],
    ['Where the water is warm and the air allows it, a storm can grow faster than anyone expects, sometimes within a single day.', []],
    ['That is why scientists watch the ocean so closely. And why preparing early matters. The ocean powers the storm. And the ocean is changing.', []],
  ],
};

export const media = 'Good: NASA SVS visualisations, GOES loops, NOAA Hurricane Hunter footage and own charts (055) are available; already used for the 063 film.';
