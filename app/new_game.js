/**
 * Set an element's text from a message key, recording the key in `data-message` as the page's labels do.
 * @param {HTMLElement} element - Leaf element to fill.
 * @param {string} messageKey - Key in game_messages.json.
 * @returns {Promise<void>}
 * @example
 * await setMessageLabel(generateBtn, 'new_game.generating');
 */
async function setMessageLabel(element, messageKey) {
  element.dataset.message = messageKey;
  element.textContent = await window.gameHelpers.resolveMessageText(messageKey);
}

/**
 * Fill the page's labels and title, and start the form at the galaxy defaults from the main process.
 * If the defaults can't be read, the values in the markup stay.
 * @returns {Promise<void>}
 * @example
 * await initializeNewGameForm();
 */
async function initializeNewGameForm() {
  try {
    await window.gameHelpers.applyMessageLabels(document, window.gameHelpers.resolveMessageText);
    document.title = await window.gameHelpers.resolveMessageText('new_game.window_title', {}, document.title);
  } catch (error) {
    reportError('Error loading new game labels:', error);
  }

  try {
    const defaults = await window.api.invoke('get-galaxy-defaults');
    const form = document.getElementById('new-game-form');
    ['systemCount', 'connectionCount', 'stellarObjectCount', 'rivalCount'].forEach(name => {
      const input = form.querySelector(`[name="${name}"]`);
      if (input && Number.isInteger(defaults?.[name])) {
        input.value = String(defaults[name]);
      }
    });
    if (Number.isInteger(defaults?.maxRivalCount)) {
      form.querySelector('[name="rivalCount"]')?.setAttribute('max', String(defaults.maxRivalCount));
    }
  } catch (error) {
    reportError('Error loading galaxy defaults:', error);
  }
}

/**
 * Log a renderer error through the shared helper, or the console if the helpers failed to load.
 * @param {string} message - Error message prefix.
 * @param {*} error - Error payload.
 * @returns {void}
 * @example
 * reportError('Error loading galaxy defaults:', error);
 */
function reportError(message, error) {
  if (window.gameHelpers?.logClientError) {
    window.gameHelpers.logClientError(message, error);
  } else {
    console.error(message, error);
  }
}

const newGameFormReady = initializeNewGameForm();

document.getElementById('new-game-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());

  // Convert numeric fields from string to number. The main process checks and clamps them again.
  data.systemCount = parseInt(data.systemCount, 10);
  data.connectionCount = parseInt(data.connectionCount, 10);
  data.stellarObjectCount = parseInt(data.stellarObjectCount, 10);
  data.rivalCount = parseInt(data.rivalCount, 10);

  // Send data to main process to create the universe
  window.api.send('create-universe', data);

  // Disable the form during document generation.
  const generateBtn = document.getElementById('generate-btn');
  generateBtn.disabled = true;
  setMessageLabel(generateBtn, 'new_game.generating')
    .catch(error => reportError('Error updating generate button:', error));
});

document.getElementById('close-btn').addEventListener('click', () => {
  window.close();
});

// Listen for the generated universe and render with D3
window.api.receive('universe-created', async (payload) => {
  const graph = payload.graph;
  const summary = payload.summary;
  renderUniverseDiagram(graph);

  // Re-enable the generate button for subsequent generations
  const generateBtn = document.getElementById('generate-btn');
  generateBtn.disabled = false;

  // Show and enable the proceed button after universe is generated
  const proceedBtn = document.getElementById('proceed-btn');
  proceedBtn.classList.remove('hidden');
  proceedBtn.disabled = false;

  // Remove any existing event listeners to avoid duplicates
  const newProceedBtn = proceedBtn.cloneNode(true);
  proceedBtn.parentNode.replaceChild(newProceedBtn, proceedBtn);

  // Add fresh event listener
  newProceedBtn.addEventListener('click', () => {
    window.api.send('proceed-to-player-creation');
  });

  try {
    await setMessageLabel(generateBtn, 'new_game.generate');
    await displayStellarObjectCounts(summary.typeTotals);
    await displayColorKey(graph.stellarObjects);
  } catch (error) {
    reportError('Error showing the generated universe:', error);
  }
});

function renderUniverseDiagram(universe) {
  const diagramElement = document.getElementById('universe-diagram');
  const width = diagramElement.clientWidth || 800;
  const height = diagramElement.clientHeight || 600;

  // Assign a color to each type
  const types = Array.from(new Set(universe.stellarObjects.map(obj => obj.type)));
  const color = d3.scaleOrdinal()
    .domain(types)
    .range(d3.schemeCategory10);

  // Map system id to the most common stellar object type in that system
  const systemType = {};
  universe.systems.forEach(sys => {
    const objs = universe.stellarObjects.filter(obj => obj.location === sys.id);
    if (objs.length > 0) {
      // Use the most common type in this system
      const typeCounts = {};
      objs.forEach(obj => { typeCounts[obj.type] = (typeCounts[obj.type] || 0) + 1; });
      systemType[sys.id] = Object.entries(typeCounts).sort((a, b) => b[1] - a[1])[0][0];
    } else {
      systemType[sys.id] = null;
    }
  });

  // Prepare nodes and links for D3
  const nodes = universe.systems.map(sys => ({
    id: sys.id,
    name: sys.name,
    type: systemType[sys.id]
  }));

  // Build unique links (avoid duplicates)
  const linkSet = new Set();
  universe.systems.forEach(sys => {
    Object.keys(sys.connections).forEach(connId => {
      const numConnId = Number(connId);
      const key = [Math.min(sys.id, numConnId), Math.max(sys.id, numConnId)].join('-');
      linkSet.add(key);
    });
  });
  const links = Array.from(linkSet).map(key => {
    const [source, target] = key.split('-').map(Number);
    return { source, target };
  });

  // Clear previous diagram and info
  d3.select("#universe-diagram").selectAll("*").remove();
  d3.select(".universe-info").remove();

  // Create container for summary and key
  d3.select(".universe-view")
    .insert("div", "#universe-diagram")
    .attr("class", "universe-info");

  // Add SVG and group for zooming
  const svg = d3.select("#universe-diagram")
    .append("svg")
    .attr("class", "universe-svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%");

  const container = svg.append("g");

  // Add zoom behavior with initial transform to fit all nodes
  const zoom = d3.zoom()
    .scaleExtent([0.2, 5])
    .on("zoom", (event) => {
      container.attr("transform", event.transform);
    });

  svg.call(zoom);

  const simulation = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).id(d => d.id).distance(50))
    .force("charge", d3.forceManyBody().strength(-120))
    .force("center", d3.forceCenter(width / 2, height / 2));

  const link = container.append("g")
    .selectAll("line")
    .data(links)
    .join("line")
    .attr("class", "universe-link");

  const node = container.append("g")
    .selectAll("circle")
    .data(nodes)
    .join("circle")
    .attr("class", "universe-node")
    .attr("r", 8)
    // TODO: Move color assignment to CSS classes based on system type
    .attr("fill", d => d.type ? color(d.type) : "#888")
    .call(drag(simulation));

  const label = container.append("g")
    .selectAll("text")
    .data(nodes)
    .join("text")
    .attr("class", "universe-label")
    .attr("dy", -12)
    .text(d => d.name);

  simulation.on("tick", () => {
    link
      .attr("x1", d => d.source.x)
      .attr("y1", d => d.source.y)
      .attr("x2", d => d.target.x)
      .attr("y2", d => d.target.y);

    node
      .attr("cx", d => d.x)
      .attr("cy", d => d.y);

    label
      .attr("x", d => d.x)
      .attr("y", d => d.y);
  });

  // After nodes are created, fit view to show all nodes
  setTimeout(() => {
    const bounds = container.node().getBBox();
    const dx = bounds.width;
    const dy = bounds.height;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;

    const scale = 0.9 / Math.max(dx / width, dy / height);
    const translate = [width / 2 - scale * x, height / 2 - scale * y];

    svg.transition()
      .duration(750)
      .call(zoom.transform, d3.zoomIdentity
        .translate(translate[0], translate[1])
        .scale(scale));
  }, 100);

  function drag(simulation) {
    function dragStarted(event, d) {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }
    function dragged(event, d) {
      d.fx = event.x;
      d.fy = event.y;
    }
    function dragEnded(event, d) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }
    return d3.drag()
      .on("start", dragStarted)
      .on("drag", dragged)
      .on("end", dragEnded);
  }
}

/**
 * Find or create a panel inside the `.universe-info` box that `renderUniverseDiagram()` builds.
 * @param {string} id - Panel element id.
 * @param {string} className - Panel CSS class.
 * @returns {HTMLElement} The emptied panel.
 * @example
 * const panel = getInfoPanel('stellar-object-summary', 'universe-summary');
 */
function getInfoPanel(id, className) {
  let panel = document.getElementById(id);
  if (!panel) {
    panel = document.createElement('div');
    panel.id = id;
    panel.className = className;
    document.querySelector('.universe-info').appendChild(panel);
  }
  panel.replaceChildren();
  return panel;
}

/**
 * Add a bold heading line to an info panel.
 * @param {HTMLElement} panel - Panel from `getInfoPanel()`.
 * @param {string} messageKey - Heading key in game_messages.json.
 * @returns {Promise<void>}
 * @example
 * await addPanelHeading(panel, 'new_game.object_counts_heading');
 */
async function addPanelHeading(panel, messageKey) {
  const heading = document.createElement('b');
  await setMessageLabel(heading, messageKey);
  panel.appendChild(heading);
}

/**
 * Show how many objects of each type the generated universe holds.
 * @param {Object<string, number>} typeTotals - Count per stellar object type.
 * @returns {Promise<void>}
 * @example
 * await displayStellarObjectCounts({ Planet: 30, Asteroid: 12 });
 */
async function displayStellarObjectCounts(typeTotals) {
  const panel = getInfoPanel('stellar-object-summary', 'universe-summary');
  await addPanelHeading(panel, 'new_game.object_counts_heading');
  for (const [type, count] of Object.entries(typeTotals)) {
    const line = document.createElement('div');
    line.textContent = await window.gameHelpers.resolveMessageText('new_game.object_count_line', { type, count });
    panel.appendChild(line);
  }
}

/**
 * Show the colour the diagram uses for each stellar object type.
 * @param {Object[]} stellarObjects - Objects with a `type`.
 * @returns {Promise<void>}
 * @example
 * await displayColorKey(graph.stellarObjects);
 */
async function displayColorKey(stellarObjects) {
  const panel = getInfoPanel('stellar-object-color-key', 'universe-color-key');
  await addPanelHeading(panel, 'new_game.color_key_heading');
  const types = Array.from(new Set(stellarObjects.map(obj => obj.type)));
  const color = d3.scaleOrdinal()
    .domain(types)
    .range(d3.schemeCategory10);

  types.forEach(type => {
    const line = document.createElement('div');
    const swatch = document.createElement('span');
    swatch.className = 'universe-color-swatch';
    swatch.style.background = color(type); // Data-driven colour, not show/hide
    const label = document.createElement('span');
    label.textContent = type;
    line.append(swatch, label);
    panel.appendChild(line);
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { newGameFormReady, initializeNewGameForm, displayStellarObjectCounts, displayColorKey };
}
