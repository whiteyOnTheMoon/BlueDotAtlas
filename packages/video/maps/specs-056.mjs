// Roadmap 056: map shot for the hurricane film — "Days later, Polo reached the coast
// of Baja California." Places come from Natural Earth; the region claim from NASA SVS 5681.
// No landfall point is drawn: the sources give no exact coordinates or date (script V2, row 1).

/** 8-s fly-in from the eastern Pacific to the Baja California peninsula. */
export function bajaLandfallSpec(doc, frames = 240) {
  const src = doc.sources.find((s) => s.id === 'nasa-svs-5681');
  if (!src) throw new Error('source nasa-svs-5681 missing');
  const hold = Math.round(frames * 0.2);
  const arrive = Math.round(frames * 0.7);
  return {
    title: 'Polo reached the coast of Baja California',
    source: `${src.publisher} – ${src.title}`,
    camera: [
      { frame: 0, lon: -105, lat: 22.5, zoom: 5.5 },
      { frame: hold, lon: -105, lat: 22.5, zoom: 5.5 },
      { frame: arrive, lon: -112, lat: 27.7, zoom: 6.2 },
    ],
    labels: [
      { text: 'PACIFIC OCEAN', lon: -120, lat: 23, on: 'sea', size: 36 },
      { text: 'MEXICO', lon: -102.5, lat: 24.5, on: 'land', size: 40 },
      { text: 'BAJA CALIFORNIA', lon: -115.4, lat: 30.3, on: 'land', size: 30, from: arrive - 30 },
    ],
    markers: [
      { place: 'Tijuana', from: arrive - 20 },
      { place: 'La Paz', from: arrive - 10 },
      { place: 'Cabo San Lucas', from: arrive, labelSide: 'left' },
    ],
  };
}
