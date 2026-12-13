// Compact, actionable feedback from the player's own unit state. Cover nearby is not a safety guarantee.
import { OK, RULES, VEHICLES, isVehicle } from '../sim/data.js';
import { groundInfo } from './terrain-info.js';
import { incomingFire } from '../sim/incoming-fire.js';
import { formationInfo } from './formation-info.js';

const POSITION_LABEL = { trench: 'Trench', nest: 'MG nest', wall: 'Parapet', foxholes: 'Foxhole' };

export function unitFeedback(g, u) {
  const fit = u.men.filter(m => m.state === OK), o = u.order;
  const vehicle = VEHICLES[u.kind], carrier = g.units?.[u.carrierUid], passenger = g.units?.[u.passengerUid];
  const incoming = incomingFire(u, g.t);
  const ambushState = u.ambushReport?.forced ? 'Ambush disrupted' : 'Ambush sprung';
  const refusal = u.refused && g.t - u.refused.t <= 12 ? u.refused.why : '';
  const where = u.path ? ` → ${g.nearestLandmark(o.x, o.y).name}` : o.type === 'fire' && o.fx !== null ? ` → ${g.nearestLandmark(o.fx, o.fy).name}` : '';
  const mission = u.mission;
  const task = carrier ? `Aboard ${carrier.id}` : u.volley ? `${u.volley.kind === 'he' ? 'HE' : 'Smoke'} · ${u.volley.left} queued`
    : u.resite ? `${g.map.positions[u.resite.position].name} · ${Math.max(0, Math.ceil(u.resite.readyAt - g.t))} s`
    : mission ? `${mission.kind === 'smoke' ? 'Smoke' : 'HE'}: ${mission.left} rounds remaining` : u.kind === 'mortar' && g.t < u.readyAt && !u.path ? `Ready in ${Math.ceil(u.readyAt - g.t)} s`
    : `${o.type === 'hold' ? 'Stopped' : o.type[0].toUpperCase() + o.type.slice(1)}${where}${passenger ? ' · ' + passenger.id + ' aboard' : ''}`;
  let cover = 'Open ground', coverDetail = 'No nearby physical cover identified.';
  const moving = !!u.moving || fit.some(m => m.moving);
  if (carrier) { cover = 'Inside APC'; coverDetail = 'Protected by the carrier’s armour.'; }
  else if (vehicle) {
    cover = u.kind === 'humvee' ? 'Light armour' : 'Armour';
    coverDetail = u.kind === 'humvee' ? 'Light armour is vulnerable to mines and explosive fire.' : 'The hull screens infantry from small-arms fire. The front armour is strongest.';
  }
  else if (moving) { cover = u.low ? 'Crawling' : 'Moving'; coverDetail = 'Moving into position; the team has not settled into its cover.'; }
  else if (fit.length) {
    const windows = fit.filter(m => m.inB).length;
    const p = u.position >= 0 ? g.map.positions[u.position] : null;
    const posted = p ? fit.filter(m => g.T.position[g.T.idx(m.x, m.y)] === p.id).length : 0;
    if (windows) { cover = `Building ${windows}/${fit.length}`; coverDetail = `${windows} of ${fit.length} men inside the building. Buildings can be damaged or collapsed.`; }
    else if (posted) {
      cover = `${POSITION_LABEL[p.kind]} ${posted}/${fit.length}`;
      coverDetail = `${posted} of ${fit.length} men at ${p.name}. Protection depends on firing direction and posture.`;
    }
    else {
      const local = fit.map(m => groundInfo(g.T, m.x, m.y));
      const n = local.filter(p => ['hard', 'cover', 'prepared'].includes(p.kind)).length;
      if (n) { cover = 'Cover nearby'; coverDetail = `${n} of ${fit.length} men near cover. Check the incoming fire direction with Sight.`; }
      else if (local.some(p => p.kind === 'conceal')) { cover = 'Concealment'; coverDetail = 'Foliage makes spotting harder; it does not stop bullets.'; }
    }
  }
  let primary = 'Ready', tone = 'steady', tip = 'Use supporting fire before crossing exposed ground.';
  if (!u.alive) { primary = 'Lost'; tone = 'lost'; tip = 'This unit can no longer take orders.'; cover = '—'; coverDetail = ''; }
  else if (carrier) { primary = 'Embarked'; tone = 'silent'; tip = `Select ${carrier.id} and unload to use the squad on foot.`; }
  else if (vehicle && u.immob) {
    primary = u.kind === 'tank' ? 'Track disabled' : 'Wheel disabled'; tone = 'bad';
    tip = u.kind === 'apc' ? 'The APC can still unload its passengers.' : 'The turret can still engage targets.';
  }
  else if (u.volley) { primary = u.volley.kind === 'he' ? 'HE burst' : 'Laying smoke'; tone = 'engaged'; tip = `MK19 ammunition · ${u.he} HE · ${u.smk} smoke.`; }
  else if (u.state === 'broken') { primary = 'Broken'; tone = 'bad'; tip = 'No orders until it rallies. Nearby friendly units and cover help recovery.'; }
  else if (u.state === 'pinned') { primary = 'Pinned'; tone = 'bad'; tip = 'Use supporting fire or smoke. Sneak sideways or back; it will not advance toward a visible threat.'; }
  else if (incoming.crossfire) { primary = 'Crossfire'; tone = 'warn'; tip = 'Screen one approach with smoke and use supporting fire before moving.'; }
  else if (incoming.flanked) { primary = 'Flank fire'; tone = 'warn'; tip = 'Check the reported direction. Turn your defence or move behind cover with supporting fire.'; }
  else if ((u.suppAvg || 0) >= RULES.supp.suppressed || fit.some(m => m.supp >= RULES.supp.pinned)) { primary = 'Under fire'; tone = 'warn'; tip = 'Reduce exposure. Use another team to suppress the threat before advancing.'; }
  else if (u.state === 'shaken') { primary = 'Shaken'; tone = 'warn'; tip = 'Accuracy is reduced. Let pressure ease and keep nearby support.'; }
  else if (u.resite) { primary = 'Re-siting'; tip = 'The team is setting up in a new nest. Use Stop to cancel.'; }
  else if (u.special) { primary = u.special.type === 'breach' ? 'Opening a crossing' : 'Clearing a mine'; tip = 'Keep this team out of incoming fire while it works.'; }
  else if (u.kind === 'flamethrower' && !u.fuel) { primary = 'Flame fuel spent'; tone = 'warn'; tip = 'The team can still use its rifles.'; }
  else if (u.kind === 'flamethrower' && g.t < u.flameReadyAt) { primary = 'Preparing next burst'; tip = 'The team can move or fire its rifles while it prepares.'; }
  else if (mission) { primary = mission.kind === 'smoke' ? 'Laying smoke' : mission.state === 'ffe' ? 'Fire for effect' : 'Ranging'; tip = mission.kind === 'smoke' ? 'Use the screen to cross or reposition.' : 'Keep friendly units clear of the target and the scatter area.'; }
  else if (u.kind === 'mortar' && g.t < u.readyAt && !u.path) { primary = 'Setting up'; tip = 'The mortar must finish setting up before it can fire.'; }
  else if (u.fireMode === 'hold' && !vehicle && u.kind !== 'mortar') { primary = 'Hold fire'; tone = 'silent'; tip = 'Still observing and reporting. Fire at will or an explicit Fire order releases its weapons.'; }
  else if (u.fireMode === 'ambush') {
    primary = u.sprung ? ambushState : `Ambush ${u.ambushRange}m`;
    tone = !u.sprung ? 'silent' : u.ambushReport?.forced ? 'warn' : 'engaged';
    if (!u.sprung) tip = `Waiting for a visible target in its ${u.ambushRange} m sector. Sweep the facing arrow to turn, or drag it in or out to change the trigger range.`;
    else tip = u.ambushReport?.forced ? 'Engaging normally when able. Restore cover or supporting fire before rearming with Ambush.' : 'Engaging normally. Select Ambush again to rearm it.';
  }
  else if (u.kind === 'rocket' && u.rockets <= 0) { primary = 'Rockets spent'; tone = 'warn'; tip = 'The team still has small arms. Use another launcher or a tank against armour.'; }
  else if ((u.kind === 'mortar' || u.kind === 'humvee') && u.he <= 0 && u.smk <= 0) { primary = 'No rounds'; tone = 'warn'; tip = 'The crew can still move and observe.'; }
  else if (u.men.some(m => m.state === OK && g.t - m.firedT < 1.5) || (vehicle && g.t - u.firedT < 1.5)) { primary = 'Firing'; tone = 'engaged'; tip = 'Keep a second team ready to flank while this unit provides fire.'; }
  else if (u.path && g.t < u.haltUntil) { primary = 'Taking cover'; tip = 'Moving in bounds. It will resume when the covering pause ends.'; }
  else if (moving) { primary = u.low ? 'Sneaking' : o.type === 'rush' ? 'Rushing' : 'Moving'; tip = u.low ? 'Low and silent. It will keep holding fire on arrival until released.' : 'Inspect amber route sections for likely exposure.'; }
  else if (u.kind === 'apc') { primary = passenger ? 'Loaded' : 'Empty'; tip = passenger ? `Use Unload to put ${passenger.id} on the ground.` : 'Load a nearby rifle squad.'; }
  else if (u.kind === 'humvee') { tip = `MK19 ammunition · ${u.he} HE · ${u.smk} smoke.`; }
  const discipline = vehicle || carrier || u.kind === 'mortar' ? '' : u.fireMode === 'hold' ? 'Hold fire' : u.fireMode === 'ambush' ? u.sprung ? ambushState : `Ambush ${u.ambushRange}m` : 'Fire at will';
  const danger = incoming.crossfire && primary !== 'Crossfire' ? 'Crossfire' : incoming.flanked && primary !== 'Flank fire' ? 'Flank fire' : '';
  const shownTask = !u.alive ? 'No orders' : [danger, discipline && discipline !== primary && u.fireMode !== 'free' ? discipline : '', task].filter(Boolean).join(' · ');
  const strength = vehicle ? `Hull ${Math.round(100 * Math.max(0, u.hp) / vehicle.hp)}%` : `${fit.length}/${u.men.length} fit`;
  const pressure = Math.round(u.suppAvg || 0), morale = Math.round(u.morale);
  const ambushDetail = u.alive && u.fireMode === 'ambush' && u.sprung && u.ambushReport
    ? `Ambush ${u.ambushReport.forced ? 'disrupted' : 'sprung'}: ${u.ambushReport.explanation}.` : '';
  const incomingDetail = incoming.sectors.length ? `Approx. incoming fire: ${incoming.bearings}.${incoming.crossfire ? ' Crossfire warning: recent fire from widely separated directions.' : incoming.flanked ? ' Recent fire from the flank or rear.' : ''}` : '';
  const formation = u.alive && u.low ? formationInfo(u) : null;
  return { primary, tone, task: shownTask, discipline, cover, coverDetail, strength, pressure, morale, refusal, incoming,
    detail: [refusal ? `Last order refused: ${refusal}.` : '', incomingDetail, ambushDetail, tip,
      formation?.wide ? `${formation.name} spreads ~${Math.round(formation.width)} m. Use File (I) to follow narrow cover.` : ''].filter(Boolean).join(' ') };
}

export function selectionFeedback(g, units) {
  if (!units.length) return null;
  if (units.length === 1) {
    const u = units[0], f = unitFeedback(g, u);
    return { title: `${u.id} · ${f.primary} · ${f.strength}`, tone: f.tone,
      detail: !u.alive ? f.detail : `${f.cover}${f.discipline ? ` · ${f.discipline}` : ''}${isVehicle(u.kind) ? '' : ` · Morale ${f.morale}% · Pressure ${f.pressure}%`}. ${f.detail}`,
      foot: f.coverDetail };
  }
  const live = units.filter(u => u.alive), pinned = live.filter(u => u.state === 'pinned').length, broken = live.filter(u => u.state === 'broken').length, silent = live.filter(u => u.fireMode === 'hold').length, crossfire = live.filter(u => incomingFire(u, g.t).crossfire).length;
  return { title: `${units.length} units selected`, tone: !live.length ? 'lost' : pinned || broken || crossfire ? 'warn' : 'steady',
    detail: [pinned ? `${pinned} pinned` : '', broken ? `${broken} broken` : '', crossfire ? `${crossfire} crossfire warning${crossfire === 1 ? '' : 's'}` : '', silent ? `${silent} holding fire` : '', live.length < units.length ? `${units.length - live.length} lost` : ''].filter(Boolean).join(' · ') || 'Each unit keeps its own cover, morale and fire discipline.',
    foot: live.length ? 'Orders apply to the whole selection. Check individual cards for refusals.' : 'Select a surviving unit to give orders.' };
}
