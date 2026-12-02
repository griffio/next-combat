import { OK, RULES, formSlots, isVehicle } from '../sim/data.js';
const NAMES = { wedge: 'Arrow', line: 'Abreast', file: 'Single file' };

// Centre-to-centre spread of fit men, not a claim that the whole route is clear for this footprint.
export function formationInfo(u, form = u.form) {
  if (isVehicle(u.kind) || u.carrierUid != null) return null;
  const n = u.men.filter(m => m.state === OK).length;
  if (!n) return null;
  const slots = formSlots(form, n), sides = slots.map(s => s[1] * RULES.form.gap[form]);
  const width = Math.max(...sides) - Math.min(...sides);
  const wide = form !== 'file' && width >= 7;
  return { width, wide, name: NAMES[form], text: form === 'file' ? 'Single file · follows the route' : `${NAMES[form]} · ~${Math.round(width)} m spread${wide ? ' · File (I) for narrow cover' : ''}` };
}
