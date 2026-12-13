// Roadmap 121, topic 3 (media bottleneck, thin news): the 2026 Gulf of America dead zone.
// One measured number and a general explainer; hypoxia happens at the sea floor and has
// almost no footage. Source fetched on 13.12.2026.
const NOS = { publisher: 'NOAA National Ocean Service', url: 'https://oceanservice.noaa.gov/facts/deadzone.html', locator: 'What is a dead zone? (updated 23.09.2026)', kind: 'primary' };

export const facts = [
  ['d1', 'The 2026 hypoxic zone in the Gulf of America measured 1,332 square miles, the second smallest in the 40-year record, measured in a ship survey from July 24 to July 30, 2026.', NOS, '1,332 square miles'],
  ['d2', 'Hypoxia means 2 milligrams of oxygen per liter or less at the bottom of the sea floor.', NOS, '2 mg/l'],
  ['d3', 'The 2025 hypoxic zone measured 4,402 square miles, the 15th smallest in the record.', NOS, '4,402 square miles'],
  ['d4', 'In a dead zone most marine life dies or, if mobile like fish, leaves the area.', NOS],
  ['d5', 'Excess nutrients from land or wastewater stimulate an overgrowth of algae, which sinks and decomposes; decomposition consumes the oxygen.', NOS],
  ['d6', 'Nutrient pollution is the primary cause of dead zones created by humans; hypoxic zones can also occur naturally.', NOS],
  ['d7', 'The northern Gulf of America has the second largest dead zone in the world.', NOS],
];
export const uncertainties = [['u1', 'Why the 2026 zone was so small is not explained by the source.']];

export const topic = { key: 'pilot-dead-zone', title: 'The Gulf’s Dead Zone Shrinks', places: ['Gulf of America'] };
export const situation = 'The 2026 Gulf of America dead zone was the second smallest in 40 years of measurements.';
export const visualIdeas = [
  ['map', 'NOAA/LSU bottom-oxygen map of the 2026 survey', 'd1'],
  ['chart', 'Hypoxic area by year since 1985', 'd3'],
];

export const chapters = [
  ['hook', 'A smaller shadow', 'This summer the Gulf’s dead zone was among the smallest ever measured.', ['d1']],
  ['context', 'What a dead zone is', 'Low oxygen at the sea floor drives life away.', ['d2', 'd4', 'd7']],
  ['event', 'The 2026 survey', 'One ship survey, one number, compared with last year.', ['d1', 'd3']],
  ['science', 'Fed by the land', 'Nutrients feed algae whose decay uses up the oxygen.', ['d5', 'd6']],
  ['consequences', 'One good year', 'The cause of the small zone is not explained.', ['u1']],
  ['conclusion', 'Watching the bottom of the sea', 'A shrinking zone is a measurement, not yet a trend.', []],
];

export const narration = {
  hook: [['This summer, a shadow over the floor of the Gulf of America was smaller than in all but one year since measurements began.', ['d1']]],
  context: [
    ['Scientists call it the dead zone. Near the sea floor, the water holds 2 milligrams of oxygen per liter or less.', ['d2']],
    ['Most marine life there dies. Fish and other animals that can swim away leave.', ['d4']],
    ['The northern Gulf has the second largest dead zone in the world.', ['d7']],
  ],
  event: [
    ['In late July 2026, a research ship surveyed it. The zone covered 1,332 square miles, the second smallest in 40 years of measurements.', ['d1']],
    ['A year earlier, it was 4,402 square miles.', ['d3']],
  ],
  science: [
    ['The cause starts on land. Excess nutrients run off the land or are piped into rivers and coasts as wastewater.', ['d5']],
    ['They make algae overgrow. The algae sink and decompose, and decomposition uses up the oxygen.', ['d5']],
    ['Dead zones can occur naturally, but nutrient pollution is the main cause of those created by people.', ['d6']],
  ],
  consequences: [['Why this year’s zone was so small is not explained by the measurement itself.', ['u1']]],
  conclusion: [['One small year is a measurement, not yet a trend.', []]],
};

export const media = 'Bottleneck: no motion footage of the sea-floor hypoxia; only the NOAA/LSU survey map, a few survey photos (rights to clear) and own charts. Long stretches would be text cards — 116 forbids that.';
