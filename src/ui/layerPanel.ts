/**
 * Persistent system rail — provider/authority context, specialist workspaces,
 * and render layers grouped by operational domain.
 */

import type { AppApi, LayerDef, LayerId } from '../app/api';

const GROUP_ORDER: LayerDef['group'][] = [
  'WORLD',
  'TRANSPORT',
  'INFRASTRUCTURE',
  'ECONOMY',
  'INTELLIGENCE',
];

const MODE_SWATCH: Partial<Record<LayerId, string>> = {
  'transport.road': 'var(--mode-road)',
  'transport.rail': 'var(--mode-rail)',
  'transport.maritime': 'var(--mode-maritime)',
  'transport.air': 'var(--mode-air)',
};

export function createLayerPanel(api: AppApi): { el: HTMLElement } {
  const el = document.createElement('div');
  el.className = 'pe-layerpanel';

  let panelCollapsed = false;
  const closedGroups = new Set<string>();

  // ---------------------------------------------------------------- header
  const head = document.createElement('div');
  head.className = 'pe-lp-head';
  const title = document.createElement('span');
  title.className = 'pe-lp-title';
  title.textContent = 'SYSTEM';
  const chevron = document.createElement('button');
  chevron.className = 'pe-lp-chevron';
  chevron.type = 'button';
  chevron.textContent = '‹';
  chevron.title = 'Collapse panel';
  chevron.setAttribute('aria-label', 'Collapse system panel');
  head.append(title, chevron);

  const body = document.createElement('div');
  body.className = 'pe-lp-body';

  // slim vertical tab shown while collapsed
  const tab = document.createElement('div');
  tab.className = 'pe-lp-tab';
  tab.textContent = 'SYSTEM';
  tab.setAttribute('aria-label', 'Open system panel');

  const context = document.createElement('section');
  context.className = 'pe-lp-context';
  const authority = document.createElement('span');
  authority.className = 'pe-lp-authority';
  const authorityLabel = api.store.projectionAuthority();
  authority.textContent = authorityLabel === 'SYNTHETIC'
    ? 'SYNTHETIC / DEMO'
    : authorityLabel === 'UNADMITTED'
      ? 'UNADMITTED / READ-ONLY'
      : 'AUTHORITY UNSPECIFIED / READ-ONLY';
  const provider = document.createElement('strong');
  provider.className = 'pe-lp-provider';
  provider.textContent = api.store.snapshot.meta.label;
  provider.title = api.store.snapshot.meta.disclaimer;
  const currentView = document.createElement('span');
  currentView.className = 'pe-lp-view';
  currentView.textContent = `${api.getPreset().toUpperCase()} VIEW`;
  const reference = document.createElement('span');
  reference.className = 'pe-lp-reference';
  const spatial = api.store.snapshot.meta.spatialReference;
  reference.textContent = `${spatial.horizontalCrs} · LON/LAT · ${spatial.geometryDimensions}D`;
  api.events.on('preset', ({ preset }) => {
    currentView.textContent = `${preset.toUpperCase()} VIEW`;
  });
  context.append(authority, provider, currentView, reference);

  const workspaces = document.createElement('nav');
  workspaces.className = 'pe-lp-workspaces';
  workspaces.setAttribute('aria-label', 'Specialist system workspaces');
  const workspaceTitle = document.createElement('span');
  workspaceTitle.className = 'pe-lp-section-title';
  workspaceTitle.textContent = 'WORKSPACES';
  workspaces.appendChild(workspaceTitle);
  for (const item of [
    { href: './twin.html', label: 'SYSTEM TWIN', current: !new URLSearchParams(location.search).has('world') },
    { href: './twin.html?world=1', label: '3D WORLD', current: new URLSearchParams(location.search).get('world') === '1' },
    { href: './scene.html', label: 'SCENE WORKSPACE', current: false },
    { href: './industrial.html', label: 'SOURCE REVIEW', current: false },
  ]) {
    const link = document.createElement('a');
    link.className = 'pe-lp-workspace';
    link.href = item.href;
    link.textContent = item.label;
    if (item.current) {
      link.classList.add('active');
      link.setAttribute('aria-current', 'page');
    }
    workspaces.appendChild(link);
  }

  const sandbox = document.createElement('section');
  sandbox.className = 'pe-lp-context';
  sandbox.setAttribute('aria-label', 'Transport sandbox');
  const sandboxTitle = document.createElement('span');
  sandboxTitle.className = 'pe-lp-section-title';
  sandboxTitle.textContent = 'TRANSPORT SANDBOX';
  const sandboxAnchor = document.createElement('strong');
  sandboxAnchor.className = 'pe-lp-provider';
  const sandboxMeta = document.createElement('span');
  sandboxMeta.className = 'pe-lp-reference';
  const sandboxNote = document.createElement('span');
  sandboxNote.className = 'pe-lp-reference';
  const paintSandbox = (): void => {
    const view = api.transportView();
    sandboxAnchor.textContent = view.anchorName ?? 'No facility selected';
    sandboxMeta.textContent = view.anchorName
      ? `HEIGHT ${view.vertical?.toUpperCase()} · ${view.routes} ROUTES · ${view.noted} NOTED${view.checkpoint ? ` · ${view.checkpoint}` : ''}`
      : 'Select a facility to open one session';
    sandboxNote.textContent = `${view.statement} Load fit: ${view.loadFit}.`;
  };
  sandbox.append(sandboxTitle, sandboxAnchor, sandboxMeta, sandboxNote);
  paintSandbox();
  api.events.on('transport', paintSandbox);
  api.events.on('select', paintSandbox);

  const layersTitle = document.createElement('div');
  layersTitle.className = 'pe-lp-section-title pe-lp-layers-title';
  layersTitle.textContent = 'VISUALIZATION LAYERS';
  body.append(context, workspaces, sandbox, layersTitle);
  el.append(head, body, tab);

  const setCollapsed = (collapsed: boolean): void => {
    panelCollapsed = collapsed;
    el.classList.toggle('collapsed', collapsed);
  };

  chevron.addEventListener('click', (e) => {
    e.stopPropagation();
    setCollapsed(true);
  });
  el.addEventListener('click', () => {
    if (panelCollapsed) setCollapsed(false);
  });

  // ---------------------------------------------------------------- rows
  const render = (layers: LayerDef[]): void => {
    body.querySelectorAll('.pe-lp-group').forEach((node) => node.remove());
    for (const group of GROUP_ORDER) {
      const inGroup = layers.filter((l) => l.group === group);
      if (!inGroup.length) continue;

      const section = document.createElement('div');
      section.className = 'pe-lp-group';
      if (closedGroups.has(group)) section.classList.add('closed');

      const groupHead = document.createElement('button');
      groupHead.className = 'pe-lp-group-head';
      groupHead.type = 'button';
      const groupLabel = document.createElement('span');
      groupLabel.textContent = group;
      const groupChevron = document.createElement('span');
      groupChevron.textContent = closedGroups.has(group) ? '+' : '−';
      groupHead.append(groupLabel, groupChevron);
      groupHead.addEventListener('click', () => {
        if (closedGroups.has(group)) closedGroups.delete(group);
        else closedGroups.add(group);
        section.classList.toggle('closed', closedGroups.has(group));
        groupChevron.textContent = closedGroups.has(group) ? '+' : '−';
      });

      const rows = document.createElement('div');
      rows.className = 'pe-lp-rows';

      for (const layer of inGroup) {
        const rowEl = document.createElement('button');
        rowEl.className = 'pe-lp-row';
        rowEl.type = 'button';
        if (layer.visible) rowEl.classList.add('on');

        const check = document.createElement('span');
        check.className = 'pe-lp-check';
        rowEl.appendChild(check);

        const swatchColor = MODE_SWATCH[layer.id];
        if (swatchColor) {
          const swatch = document.createElement('span');
          swatch.className = 'pe-lp-swatch';
          swatch.style.background = swatchColor;
          rowEl.appendChild(swatch);
        }

        const label = document.createElement('span');
        label.className = 'pe-lp-label';
        label.textContent = layer.label;
        rowEl.appendChild(label);

        rowEl.addEventListener('click', () => {
          api.setLayerVisible(layer.id, !rowEl.classList.contains('on'));
        });

        rows.appendChild(rowEl);
      }

      section.append(groupHead, rows);
      body.appendChild(section);
    }
  };

  render(api.getLayers());
  api.events.on('layersChange', ({ layers }) => render(layers));

  return { el };
}
