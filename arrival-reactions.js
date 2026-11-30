import { translator } from './ui-i18n.js';

const reactionFeatures = {focus:'quiet',talk:'area_connect',cold:'avoid_cold',hot:'avoid_hot'};
const incompatible = {
  focus:['area_connect'],
  talk:['quiet','area_east','area_west'],
  cold:['avoid_hot'],
  hot:['avoid_cold']
};
export const arrivalReactions = [...Object.keys(reactionFeatures),'other'];
export const isTemperatureReaction = reaction => reaction === 'cold' || reaction === 'hot';

export function applyArrivalReaction(features, reaction) {
  if (reaction === 'other') return [...features];
  const feature = reactionFeatures[reaction];
  return [...new Set([...features.filter(item => !incompatible[reaction].includes(item)),feature])];
}

export function activeArrivalReactions(features) {
  return Object.entries(reactionFeatures).filter(([,feature]) => features.includes(feature)).map(([reaction]) => reaction);
}

export function clearArrivalTemperature(features) {
  return features.filter(feature => feature !== reactionFeatures.cold && feature !== reactionFeatures.hot);
}

export function arrivalReactionReason(reactions, locale, {rememberedTemperature = false} = {}) {
  const words = translator(locale)('arrivalSeatReasons');
  const temperature = rememberedTemperature ? reactions.find(isTemperatureReaction) : undefined;
  const keys = temperature ? [...reactions.filter(reaction => reaction !== temperature),temperature+'Remembered'] : reactions;
  const clauses = keys.map(key => words[key]);
  if (!clauses.length) return null;
  if (locale !== 'en') return clauses.join('、')+(temperature?'ます。':'ました。');
  const reason = clauses.length === 1 ? clauses[0] : clauses.slice(0,-1).join(', ')+' and '+clauses.at(-1);
  return reason[0].toUpperCase()+reason.slice(1)+'.';
}
