const $ = (id) => document.getElementById(id);
const presets = {
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
};
const tiers = { public: 'Public Free Tier', demo: 'CoinGecko Demo API', pro: 'CoinGecko Pro Onchain' };
const tabs = [...document.querySelectorAll('[role="tab"]')];
const guardForm = $('guard-form');
const guardInputs = guardForm.elements;
const narrowChart = matchMedia('(max-width: 600px)');
let activeReport;
let analysisRequest;
let guardRequest;
let scenarioRevision = 0;
let trendingRequest;
let trendingLoaded = false;

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (char) => entities[char]);
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return escapeHtml(url.href);
  } catch {
    return '';
  }
  return '';
}

function link(value, label) {
  const href = safeUrl(value);
  return href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>` : 'N/A';
}

const attribution = `<div class="source-links">${link('https://www.coingecko.com/en/api', 'Powered by CoinGecko API')}${link('https://www.geckoterminal.com', 'On-chain DEX data by GeckoTerminal')}</div>`;
const numeric = (value) => typeof value === 'number' && Number.isFinite(value);
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const preciseUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 6 });
const usd = (value) => numeric(value) ? compactUsd.format(value) : 'N/A';
const price = (value) => numeric(value) ? (value === 0 || Math.abs(value) >= 100 ? dollars : preciseUsd).format(value) : 'N/A';
const pct = (value, signed = false) => numeric(value) ? `${signed && value > 0 ? '+' : ''}${value.toFixed(2)}%` : 'N/A';
const count = (value) => numeric(value) ? value.toLocaleString('en-US') : 'N/A';
const displayTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'N/A' : date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
};

function pill(label, tone = '') {
  return `<span class="pill tag ${escapeHtml(tone)}">${escapeHtml(label)}</span>`;
}

function change(value) {
  return pill(pct(value, true), value > 0 ? 'positive' : value < 0 ? 'negative' : '');
}

function metric(label, value, meta = '') {
  return `<article class="card metric"><h3>${escapeHtml(label)}</h3><p class="value">${escapeHtml(value)}</p>${meta ? `<p class="meta">${meta}</p>` : ''}</article>`;
}

function table(headers, rows, label) {
  return `<div class="table-scroll" role="region" aria-label="${escapeHtml(label)}" tabindex="0"><table aria-label="${escapeHtml(label)}"><thead><tr>
    ${headers.map((header) => `<th scope="col">${escapeHtml(header)}</th>`).join('')}
    </tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function provenance(records) {
  const rows = records.map((source) => `<tr>
    <td>${escapeHtml(source.provider)}<br><code>${escapeHtml(source.id)}</code></td>
    <td>${escapeHtml(source.endpoint)}</td><td>${escapeHtml(source.tier)}</td>
    <td>${source.cached ? 'Yes' : 'No'}</td><td>${escapeHtml(displayTime(source.fetchedAt))}</td>
    <td>${link(source.sourceUrl, 'Open source')}${source.note ? `<br>${escapeHtml(source.note)}` : ''}</td>
  </tr>`);
  return `<details class="card"><summary>Source Provenance Audit Trail (${records.length})</summary>
    ${rows.length ? table(['Provider / ID', 'Endpoint', 'Tier', 'Cached', 'Fetched at', 'Source'], rows, 'Sources') : '<p class="empty">No source records were returned.</p>'}
  </details>`;
}

function poolTable(pools, trending = false) {
  if (!pools.length) return '<p class="empty">No pools were returned.</p>';
  const headers = ['Pool Pair', 'DEX', ...(trending ? ['Price USD', '24h Change'] : []), 'Liquidity', '24h Volume', '24h Buys / Sells'];
  if (trending) headers.push('Base Token');
  const rows = pools.map((pool) => `<tr>
    <td>${safeUrl(pool.sourceUrl) ? link(pool.sourceUrl, pool.name) : escapeHtml(pool.name)}</td>
    <td>${escapeHtml(pool.dex)}</td>
    ${trending ? `<td class="number">${escapeHtml(price(pool.priceUsd))}</td><td>${change(pool.priceChange24hPct)}</td>` : ''}
    <td class="number">${escapeHtml(usd(pool.reserveUsd))}</td><td class="number">${escapeHtml(usd(pool.volume24hUsd))}</td>
    <td class="number">${escapeHtml(count(pool.txns24hBuys))} / ${escapeHtml(count(pool.txns24hSells))}</td>
    ${trending ? `<td>${pool.baseTokenAddress ? `<button class="compact" data-mint="${escapeHtml(pool.baseTokenAddress)}">Analyze Base Token →</button>` : 'N/A'}</td>` : ''}
  </tr>`);
  return table(headers, rows, trending ? 'Trending pools' : 'Top Solana DEX pools');
}

function chart(candles) {
  const points = candles.filter((candle) => numeric(candle.timestamp) && numeric(candle.close))
    .sort((a, b) => a.timestamp - b.timestamp);
  if (!points.length) return '<p class="empty">No 24h OHLCV candles available for this token.</p>';
  const timestamp = (candle) => candle.timestamp < 1e12 ? candle.timestamp * 1000 : candle.timestamp;
  const width = narrowChart.matches ? 390 : 1000;
  const left = narrowChart.matches ? 65 : 87;
  const right = width - 20;
  const top = 17;
  const bottom = 179;
  const min = Math.min(...points.map((point) => point.close));
  const max = Math.max(...points.map((point) => point.close));
  const first = timestamp(points[0]);
  const last = timestamp(points.at(-1));
  const position = (point) => [
    first === last ? (left + right) / 2 : left + (timestamp(point) - first) / (last - first) * (right - left),
    min === max ? (top + bottom) / 2 : bottom - (point.close - min) / (max - min) * (bottom - top),
  ];
  const positions = points.map(position);
  const line = positions.map(([x, y]) => `${x},${y}`).join(' ');
  const grid = [max, (max + min) / 2, min].map((value, index) => {
    const y = top + (bottom - top) * index / 2;
    return `<path d="M${left} ${y}H${right}" stroke="#263449"/><text x="${left - 10}" y="${y + 4}" text-anchor="end">${escapeHtml(price(value))}</text>`;
  }).join('');
  const tickFractions = narrowChart.matches ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1];
  const ticks = (first === last ? [0.5] : tickFractions).map((fraction) => {
    const time = displayTime(first + (last - first) * fraction).slice(11, 16);
    return `<text x="${left + (right - left) * fraction}" y="202" text-anchor="middle">${escapeHtml(time)}</text>`;
  }).join('');
  const dots = positions.map(([x, y], index) => {
    const candle = points[index];
    const detail = `${displayTime(timestamp(candle))} · Open ${price(candle.open)} · High ${price(candle.high)} · Low ${price(candle.low)} · Close ${price(candle.close)} · Volume ${usd(candle.volumeUsd)}`;
    return `<circle cx="${x}" cy="${y}" r="9" fill="transparent" tabindex="${index === points.length - 1 ? '0' : '-1'}" role="img" aria-label="${escapeHtml(detail)}" data-point="${escapeHtml(detail)}"><title>${escapeHtml(detail)}</title></circle>`;
  }).join('');
  const targetWidths = positions.map(([x], index) => {
    const start = index === 0 ? left : (x + positions[index - 1][0]) / 2;
    const end = index === positions.length - 1 ? right : (x + positions[index + 1][0]) / 2;
    return `<rect x="${start}" y="${top}" width="${end - start}" height="${bottom - top}" fill="transparent" data-candle="${index}"/>`;
  }).join('');
  return `<figure class="chart"><svg viewBox="0 0 ${width} 213" role="group" aria-label="24-hour closing prices in US dollars. Use arrow keys on a price point.">
    <defs><linearGradient id="chart-fill" x2="0" y2="1"><stop stop-color="#14f195" stop-opacity=".26"/><stop offset="1" stop-color="#14f195" stop-opacity=".015"/></linearGradient></defs>
    ${grid}<polygon points="${positions[0][0]},${bottom} ${line} ${positions.at(-1)[0]},${bottom}" fill="url(#chart-fill)"/>
    <polyline points="${line}" fill="none" stroke="#14f195" stroke-width="2.3" stroke-linejoin="round"/>
    <circle cx="${positions.at(-1)[0]}" cy="${positions.at(-1)[1]}" r="3.5" fill="#14f195"/>
    ${ticks}${targetWidths}${dots}</svg><figcaption class="chart-tooltip">Hover or focus a price point for OHLCV. Times in UTC.</figcaption></figure>`;
}

function authority(revoked) {
  if (revoked === true) return pill('REVOKED (Safe)', 'tone-low');
  if (revoked === false) return pill('ACTIVE (Risk)', 'tone-critical');
  return pill('N/A');
}

function security(securityReport) {
  const { slot, mintAuthorityRevoked, freezeAuthorityRevoked, tokenProgram, isToken2022, token2022Extensions,
    holderConcentrationUnavailableReason, top1HolderPct, top5HoldersPct, top10HoldersPct, top20HoldersPct, topHolders, warnings } = securityReport;
  const groups = [['Top 1', top1HolderPct], ['Top 5', top5HoldersPct], ['Top 10', top10HoldersPct], ['Top 20', top20HoldersPct]];
  const knownPrograms = {
    TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: 'SPL Token',
    'spl-token': 'SPL Token',
  };
  const holders = topHolders.slice(0, 5).map(({ address, percentageOfSupply }) => `<tr>
    <td><code title="${escapeHtml(address)}">${escapeHtml(address.length > 16 ? address.slice(0, 8) + '…' + address.slice(-6) : address)}</code></td>
    <td class="number">${escapeHtml(pct(percentageOfSupply))}</td></tr>`);
  return `<article class="card"><div class="section-heading"><h2>Solana Mainnet Security</h2>${pill(slot === null ? 'RPC slot N/A' : `RPC slot #${count(slot)}`)}</div>
    <div class="security-meta">
      <div><h3>Mint Authority</h3>${authority(mintAuthorityRevoked)}</div>
      <div><h3>Freeze Authority</h3>${authority(freezeAuthorityRevoked)}</div>
      <div><h3>Token Program</h3><div class="chips">${pill(isToken2022 ? 'Token-2022' : (Object.hasOwn(knownPrograms, tokenProgram) ? knownPrograms[tokenProgram] : (tokenProgram ?? 'N/A')))}${token2022Extensions.map((extension) => pill(extension)).join('')}</div></div>
    </div>
    <h3>Top Holder Concentration</h3>
    ${holderConcentrationUnavailableReason
      ? `<p class="empty">${escapeHtml(holderConcentrationUnavailableReason)}</p>`
      : `<div class="grid"><div class="concentration">${groups.map(([label, value]) => `<div class="bar-row"><span>${label}</span>
        ${numeric(value) ? `<progress aria-label="${label} holders’ share of supply" max="100" value="${Math.min(100, Math.max(0, value))}"></progress>` : '<span></span>'}
        <span>${escapeHtml(pct(value))}</span></div>`).join('')}</div>
        ${holders.length ? table(['Top 5 holder accounts', 'Supply share'], holders, 'Top 5 holder accounts') : '<p class="empty">No holder accounts were returned.</p>'}</div>`}
    ${warnings.length ? `<ul class="factor-list">${warnings.map((warning) => `<li><p>${escapeHtml(warning)}</p></li>`).join('')}</ul>` : ''}
  </article>`;
}

function riskFactors(factors) {
  if (!factors.length) return '<p class="empty">No risk factors were returned.</p>';
  return `<ul class="factor-list">${factors.map((factor) => `<li>
    <div class="factor-top">${pill(factor.severity.toUpperCase(), `tone-${factor.severity}`)}
      <strong>${escapeHtml(factor.title)}</strong>${pill(factor.penalty === 0 ? '0' : -Math.abs(factor.penalty))}</div>
    <p>${escapeHtml(factor.detail)}</p><span class="source-id">[Source] ${escapeHtml(factor.sourceRef)}</span>
    </li>`).join('')}</ul>`;
}

function renderReport(report) {
  const { market, risk, resolvedMint, solanaSecurity, memoMarkdown, generatedAt } = report;
  const tone = `tone-${risk.level.toLowerCase()}`;
  const avatar = safeUrl(market.imageUrl);
  const ratio = risk.metrics.liquidityToFdvRatio;
  $('report').innerHTML = `
    <div class="hero">
      <article class="card">
        <div class="identity"><span class="avatar" aria-hidden="true">${escapeHtml(market.symbol.slice(0, 1).toUpperCase() || 'S')}${avatar ? `<img src="${avatar}" alt="">` : ''}</span>
          <div><h2>${escapeHtml(market.name)}</h2><code>${escapeHtml(market.symbol.toUpperCase())}</code></div></div>
        <div class="mint-row"><code>${escapeHtml(resolvedMint)}</code><button type="button" data-copy="mint" aria-label="Copy mint address">Copy</button></div>
        <div class="identity-actions">
          <button type="button" class="compact" id="send-to-guard">Test in Price-Guard →</button>
          ${pill(market.coingeckoRank === null ? 'Rank N/A' : `CoinGecko #${count(market.coingeckoRank)}`)}
          ${market.categories.map((category) => pill(category)).join('')}
        </div>
      </article>
      <article class="card gauge-card ${escapeHtml(tone)}">
        <svg class="gauge" viewBox="0 0 112 112" role="img" aria-label="Risk score ${escapeHtml(risk.score)} out of 100, higher is safer">
          <circle cx="56" cy="56" r="47" fill="none" stroke="#273249" stroke-width="8"/>
          <circle class="score-ring" cx="56" cy="56" r="47" fill="none" stroke-width="8" pathLength="100" stroke-dasharray="${escapeHtml(risk.score)} 100" stroke-linecap="round" transform="rotate(-90 56 56)"/>
          <text x="56" y="57" text-anchor="middle">${escapeHtml(risk.score)}</text><text class="scale" x="56" y="74" text-anchor="middle">/ 100</text>
        </svg>
        <div><div class="chips"><h2>Risk Assessment</h2>${pill(risk.level, tone)}</div><p class="summary">${escapeHtml(risk.summary)}</p></div>
      </article>
    </div>
    <div class="grid market">
      ${metric('Live USD Price', price(market.priceUsd), `${change(market.priceChange24hPct)} 24h`)}
      ${metric('Market Cap', usd(market.marketCapUsd), `FDV <code>${escapeHtml(usd(market.fdvUsd))}</code>`)}
      ${metric('24h Volume', usd(market.volume24hUsd))}
      ${metric('Total Solana DEX Liquidity', usd(market.totalLiquidityUsd), `Liquidity / FDV <code>${escapeHtml(pct(numeric(ratio) ? ratio * 100 : null))}</code>`)}
    </div>
    <article class="card chart-panel">
      <div class="section-heading"><h2>24h Live Price</h2>${pill(displayTime(generatedAt))}</div>
      ${attribution}<div id="price-chart"></div>
    </article>
    ${security(solanaSecurity)}
    <div class="grid">
      <article class="card"><h2>Risk Factors</h2>${riskFactors(risk.factors)}</article>
      <article class="card"><h2>Top Solana DEX Pools</h2>${poolTable(market.topPools)}${attribution}</article>
    </div>
    <article class="card">
      <div class="section-heading"><h2>Grounded Due-Diligence Memo</h2><button type="button" data-copy="memo">Copy Markdown Memo</button></div>
      <pre tabindex="0" aria-label="Markdown due-diligence memo">${escapeHtml(memoMarkdown)}</pre>
    </article>
    ${provenance(report.provenance)}`;
  const image = $('report').querySelector('.avatar img');
  if (image) {
    image.addEventListener('error', () => image.remove());
    if (image.complete && image.naturalWidth === 0) image.remove();
  }
  renderChart(market.ohlcv24h);
}

function renderChart(candles) {
  const priceChart = $('price-chart');
  if (!priceChart) return;
  priceChart.innerHTML = chart(candles);
  const figure = priceChart.querySelector('.chart');
  if (figure) bindChart(figure);
}

narrowChart.addEventListener('change', () => {
  if (activeReport) renderChart(activeReport.market.ohlcv24h);
});

function bindChart(figure) {
  const points = [...figure.querySelectorAll('[data-point]')];
  const tooltip = figure.querySelector('figcaption');
  const show = (point) => { tooltip.textContent = point.dataset.point; };
  const reveal = (event) => {
    if (event.target.matches('[data-point]')) show(event.target);
    if (event.target.matches('[data-candle]')) show(points[Number(event.target.dataset.candle)]);
  };
  figure.addEventListener('pointerover', reveal);
  figure.addEventListener('click', reveal);
  figure.addEventListener('focus', (event) => {
    if (event.target.matches('[data-point]')) show(event.target);
  }, true);
  figure.addEventListener('keydown', (event) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction || !event.target.matches('[data-point]')) return;
    event.preventDefault();
    const index = points.indexOf(event.target);
    const next = points[Math.min(points.length - 1, Math.max(0, index + direction))];
    event.target.setAttribute('tabindex', '-1');
    next.setAttribute('tabindex', '0');
    next.focus();
    show(next);
  });
}

async function request(path, options) {
  const response = await fetch(path, { headers: { Accept: 'application/json' }, ...options });
  if (!response.ok) throw new Error(`Request failed (HTTP ${response.status}). Try again in a moment.`);
  return response.json();
}

function feedback(id, message, error = false) {
  const element = $(id);
  element.textContent = message;
  element.classList.toggle('error', error);
}

function activate(id, focus = false) {
  for (const tab of tabs) {
    const panel = tab.getAttribute('aria-controls');
    const selected = panel === id;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(panel).hidden = !selected;
    if (selected && focus) tab.focus();
  }
  if (id === 'trending' && !trendingLoaded && !trendingRequest) void loadTrending();
}

async function analyze(query) {
  if (!query) return;
  $('query').value = query;
  analysisRequest?.abort();
  const controller = new AbortController();
  analysisRequest = controller;
  $('report').replaceChildren();
  $('report').setAttribute('aria-busy', 'true');
  feedback('analyze-status', `Fetching market and Solana mainnet data for ${query}…`);
  try {
    const report = await request(`/api/analyze?${new URLSearchParams({ query })}`, { signal: controller.signal });
    if (analysisRequest !== controller) return;
    renderReport(report);
    activeReport = report;
    feedback('analyze-status', '');
  } catch (error) {
    if (analysisRequest === controller) feedback('analyze-status', error.message, true);
  } finally {
    if (analysisRequest === controller) {
      $('report').removeAttribute('aria-busy');
      analysisRequest = null;
    }
  }
}

function prefillGuard(report) {
  guardInputs.mintAddress.value = report.resolvedMint;
  guardInputs.quotedPriceUsd.value = report.market.priceUsd ?? '';
}

function renderGuard(result) {
  const tone = `tone-${result.decision.toLowerCase()}`;
  const icons = { ALLOW: '✓', WARN: '!', BLOCK: '×' };
  $('guard-result').innerHTML = `
    <article class="card verdict ${escapeHtml(tone)}">
      <div class="section-heading"><h2 class="tag"><span aria-hidden="true">${escapeHtml(icons[result.decision] ?? '')}</span> ${escapeHtml(result.decision)}</h2>${pill(displayTime(result.generatedAt))}</div>
      <p>${escapeHtml(result.symbol)} quote at ${escapeHtml(price(result.quotedPriceUsd))} for ${escapeHtml(price(result.tradeSizeUsd))}. ${escapeHtml(result.reasons[0] ?? '')}</p>
    </article>
    <div class="grid guard-metrics">
      ${metric('Reference CoinGecko Price', price(result.referencePriceUsd))}
      ${metric('Quote Deviation', pct(result.deviationPct, true), `Threshold ${escapeHtml(pct(result.thresholds.maxDeviationPct))}`)}
      ${metric('Estimated AMM Price Impact', pct(result.estimatedPriceImpactPct), `Threshold ${escapeHtml(pct(result.thresholds.maxPriceImpactPct))}`)}
      ${metric('Deepest Pool Reserve', usd(result.deepestPoolReserveUsd))}
      ${metric('Recommended Max Safe Trade', usd(result.recommendedMaxTradeUsd))}
    </div>
    <article class="card"><h2>Guardrail Reasons</h2>
      ${result.reasons.length ? `<ul class="factor-list">${result.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>` : '<p class="empty">No reasons were returned.</p>'}
      ${attribution}
    </article>
    ${provenance(result.provenance)}`;
}

async function evaluateSwap() {
  guardRequest?.abort();
  const controller = new AbortController();
  guardRequest = controller;
  $('guard-result').replaceChildren();
  $('guard-result').setAttribute('aria-busy', 'true');
  feedback('guard-status', 'Evaluating quote against current market data…');
  const body = {
    mintAddress: guardInputs.mintAddress.value.trim(),
    quotedPriceUsd: guardInputs.quotedPriceUsd.valueAsNumber,
    tradeSizeUsd: guardInputs.tradeSizeUsd.valueAsNumber,
    maxDeviationPct: guardInputs.maxDeviationPct.valueAsNumber,
    maxPriceImpactPct: guardInputs.maxPriceImpactPct.valueAsNumber,
  };
  try {
    if (!body.mintAddress || Object.values(body).slice(1).some((value) => !(value > 0))) {
      throw new Error('Enter a token and positive values for price, size, and both thresholds.');
    }
    const result = await request('/api/price-guard', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (guardRequest !== controller) return;
    renderGuard(result);
    feedback('guard-status', '');
  } catch (error) {
    if (guardRequest === controller) feedback('guard-status', error.message, true);
  } finally {
    if (guardRequest === controller) {
      $('guard-result').removeAttribute('aria-busy');
      guardRequest = null;
    }
  }
}

async function loadTrending() {
  trendingRequest?.abort();
  const controller = new AbortController();
  trendingRequest = controller;
  $('refresh').disabled = true;
  $('trending-result').setAttribute('aria-busy', 'true');
  feedback('trending-status', 'Fetching trending Solana pools…');
  try {
    const report = await request('/api/trending?limit=12', { signal: controller.signal });
    if (trendingRequest !== controller) return;
    $('trending-result').innerHTML = `<article class="card">
      <div class="section-heading"><h2>Solana DEX Activity</h2>${pill(displayTime(report.generatedAt))}</div>
      ${attribution}${poolTable(report.pools, true)}
    </article>${provenance(report.provenance)}`;
    trendingLoaded = true;
    feedback('trending-status', '');
  } catch (error) {
    if (trendingRequest === controller) feedback('trending-status', error.message, true);
  } finally {
    if (trendingRequest === controller) {
      $('refresh').disabled = false;
      $('trending-result').removeAttribute('aria-busy');
      trendingRequest = null;
    }
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => activate(tab.getAttribute('aria-controls')));
  tab.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(tab);
    const destinations = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    activate(tabs[destinations[event.key]].getAttribute('aria-controls'), true);
  });
}

$('analyze-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const query = $('query').value.trim();
  if (query) void analyze(query);
  else feedback('analyze-status', 'Enter a Solana symbol or mint address.', true);
});

for (const [symbol, mint] of Object.entries(presets)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = symbol;
  button.addEventListener('click', () => void analyze(mint));
  $('presets').append(button);
}

$('report').addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button || !activeReport) return;
  if (button.id === 'send-to-guard') {
    scenarioRevision++;
    guardRequest?.abort();
    guardRequest = null;
    $('guard-result').removeAttribute('aria-busy');
    $('guard-result').replaceChildren();
    feedback('guard-status', '');
    prefillGuard(activeReport);
    activate('guard', true);
  }
  if (button.dataset.copy) {
    const value = button.dataset.copy === 'memo' ? activeReport.memoMarkdown : activeReport.resolvedMint;
    const label = button.dataset.copy === 'memo' ? 'Copy Markdown Memo' : 'Copy';
    try {
      await navigator.clipboard.writeText(value);
      button.textContent = 'Copied!';
      $('copy-status').textContent = 'Copied to clipboard.';
    } catch {
      button.textContent = 'Copy unavailable';
      $('copy-status').textContent = 'Could not access the clipboard.';
    }
    setTimeout(() => { button.textContent = label; }, 1700);
  }
});

guardForm.addEventListener('submit', (event) => {
  event.preventDefault();
  scenarioRevision++;
  void evaluateSwap();
});

const scenarios = {
  retail: { multiplier: 1, size: 250 },
  stale: { multiplier: 1.08, size: 1000 },
  whale: { multiplier: 1, size: 250000 },
};
for (const button of document.querySelectorAll('[data-scenario]')) {
  button.addEventListener('click', async () => {
    const revision = ++scenarioRevision;
    const query = guardInputs.mintAddress.value.trim() || activeReport?.resolvedMint || 'JUP';
    guardRequest?.abort();
    guardRequest = null;
    $('guard-result').removeAttribute('aria-busy');
    $('guard-result').replaceChildren();
    button.disabled = true;
    feedback('guard-status', 'Preparing demo quote…');
    try {
      const report = [activeReport?.resolvedMint, activeReport?.market.symbol, activeReport?.query].includes(query)
        ? activeReport
        : await request(`/api/analyze?${new URLSearchParams({ query })}`);
      if (revision !== scenarioRevision) return;
      const reference = report.market.priceUsd;
      if (!numeric(reference) || reference <= 0) throw new Error('A live reference price is unavailable for this demo.');
      const { multiplier, size } = scenarios[button.dataset.scenario];
      prefillGuard(report);
      guardInputs.quotedPriceUsd.value = reference * multiplier;
      guardInputs.tradeSizeUsd.value = size;
      guardInputs.maxDeviationPct.value = 2;
      guardInputs.maxPriceImpactPct.value = 3;
      await evaluateSwap();
    } catch (error) {
      if (revision === scenarioRevision) feedback('guard-status', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

$('refresh').addEventListener('click', () => void loadTrending());
$('trending-result').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-mint]');
  if (!button) return;
  activate('analyze', true);
  void analyze(button.dataset.mint);
});

request('/api/health').then((health) => {
  $('api-tier').textContent = tiers[health.apiTier] ?? 'Unknown API tier';
  $('mcp-status').textContent = health.ok ? `MCP Ready (${health.mcpEndpoint})` : 'MCP unavailable';
  $('mcp-status').classList.toggle('ready', health.ok === true);
}).catch(() => {
  $('api-tier').textContent = 'API unavailable';
  $('mcp-status').textContent = 'MCP status unavailable';
});
void analyze('JUP');
