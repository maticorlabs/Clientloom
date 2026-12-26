const SAFE = /^(https?:\/\/|#|\/(?!\/)|mailto:)/i;
const PROPERTIES = new Set(['value', 'checked', 'disabled', 'selected', 'indeterminate', 'hidden', 'open']);

function add(element, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === true) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return element;
}

/**
 * Creates an element. Text always becomes text, never HTML, and links accept only harmless
 * addresses, because names and addresses can come from foreign websites.
 */
export function h(tag, props, ...children) {
  const element = document.createElement(tag);
  if (props instanceof Node || Array.isArray(props) || typeof props !== 'object') return add(element, [props, ...children]);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || (value === false && !PROPERTIES.has(name))) continue;
    if (name === 'on') for (const [event, handler] of Object.entries(value)) element.addEventListener(event, handler);
    else if (name === 'data') Object.assign(element.dataset, value);
    else if (name === 'href') { if (SAFE.test(value)) element.setAttribute('href', value); } else if (PROPERTIES.has(name)) element[name] = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  return add(element, children);
}

export function svg(tag, props = {}, ...children) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(props)) if (value !== undefined && value !== null) element.setAttribute(name, value);
  return add(element, children);
}

export const replace = (element, ...children) => { element.replaceChildren(); return add(element, children); };

/** A link to another website. */
export const external = (address, text = address) => (/^https?:\/\//i.test(address ?? '') ? h('a', { href: address, target: '_blank', rel: 'noopener noreferrer' }, text) : h('span', text));
