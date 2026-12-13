// Roadmap 096: the research pipeline over fixtures, without a database.
// Mirrors packages/db (topic-cluster-service rebuild + dto, claim-service) step by step:
// 086 clustering → 088 taxonomy → 087 independence → 089 scorecard → 094 traffic light,
// and per claim 090 assessment / status-change problems → 091 timing → 092 review.
import { clusterNewsItems } from '../../packages/core/dist/clustering.js';
import { sourceIndependence } from '../../packages/core/dist/independence.js';
import { classifyTopic, placeLocation } from '../../packages/core/dist/taxonomy.js';
import { scoreTopic } from '../../packages/core/dist/scorecard.js';
import { trafficLight } from '../../packages/core/dist/discover.js';
import { assessClaim, statusChangeProblems } from '../../packages/core/dist/claims.js';
import { claimTiming } from '../../packages/core/dist/research-dates.js';
import { reviewClaim } from '../../packages/core/dist/research-review.js';

const text = (i) => i.title + '. ' + (i.summary ?? '');

export function analyzeTopics(items, now) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const clusters = clusterNewsItems(
    items.map((i) => ({
      id: i.id,
      title: i.title,
      summary: i.summary ?? null,
      publishedAt: i.publishedAt ?? null,
      sourceId: i.sourceId,
      credit: i.credit ?? null,
    })),
  );
  return clusters.map((c) => {
    const members = c.members.map((m) => byId.get(m.id));
    const taxonomy = classifyTopic({
      texts: members.map(text),
      eventType: c.eventType,
      places: c.places,
      firstPublishedAt: c.firstPublishedAt,
      lastPublishedAt: c.lastPublishedAt,
    });
    const independence = sourceIndependence(
      members.map((m) => ({
        id: m.id,
        title: m.title,
        summary: m.summary ?? null,
        url: m.url,
        sourceId: m.sourceId,
        sourceName: m.sourceName ?? null,
        credit: m.credit ?? null,
        publishedAt: m.publishedAt ?? null,
      })),
    );
    const scorecard = scoreTopic({
      eventType: c.eventType,
      namedEvent: c.namedEvent,
      categories: taxonomy.categories.map((x) => x.id),
      institutions: c.institutions,
      hasMapPoint: taxonomy.location.point !== null,
      placeCount: placeLocation(c.places).places.length,
      itemCount: members.length,
      independentOrigins: independence.independentOrigins,
      primaryOrigins: independence.origins.filter((o) => o.originator !== null).length,
      firstPublishedAt: c.firstPublishedAt,
      lastPublishedAt: c.lastPublishedAt,
      texts: members.map(text),
      now,
    });
    return { cluster: c, taxonomy, independence, scorecard, light: trafficLight(scorecard) };
  });
}

export function analyzeClaim(claim, evidence, now) {
  const full = {
    statement: claim.statement,
    kind: claim.kind ?? 'measurement',
    keyFigure: claim.keyFigure ?? false,
    value: claim.value ?? null,
    unit: claim.unit ?? null,
    status: claim.status ?? 'unverified',
    confidence: claim.confidence ?? 'medium',
    uncertaintyNote: claim.uncertaintyNote ?? null,
    observedAt: claim.observedAt ?? null,
    observedUntil: claim.observedUntil ?? null,
  };
  return {
    assessment: assessClaim(full, evidence),
    statusChangeProblems: statusChangeProblems(full, evidence),
    timing: claimTiming(full, evidence, now),
    review: reviewClaim(full, evidence),
  };
}
