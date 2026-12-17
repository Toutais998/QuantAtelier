// QuantAtelier — beginner glossary and dynamic "为什么" callout generators.
// Pure data + functions (no DOM), keyed on live params/metrics.

export const GLOSSARY = {
  '基差':
    '永续合约价格与现货价格之差（通常以 bps 计），套利持有期间基差走阔或收敛都会影响两条腿的账面盈亏。',
  '滑点':
    '订单实际成交价与下单时参考价之间的偏差，通常用 bps 衡量，下单规模越大、盘口越薄，滑点越高。',
  '最大回撤':
    '权益从历史高点下跌到随后低点的最大百分比，用来衡量策略最坏情况下需要多久才能回本。',
  '夏普比率':
    '单位波动率所获得的超额收益，数值越高说明收益曲线相对波动越平滑，但也会受采样周期影响。',
  'Delta中性':
    '同时持有方向相反、价值敞口大致相等的现货与永续仓位，使标的价格涨跌对组合净值的直接影响接近于零。',
  '资金费率':
    '永续合约每隔固定时间在多空之间支付的费率，正费率时空头收取、多头支付，本工坊按每 8 小时结算一次。',
  'Maker/Taker':
    '挂单等待成交（Maker）通常费率更低，主动吃单成交（Taker）通常费率更高，频繁吃单会放大交易成本。',
  '冷却期':
    '平仓后必须等待的若干根 K 线，期间禁止再次开仓，用来减少震荡市中的反复打脸与无效换手。',
  '未来函数':
    '在回测中偷看未来 K 线信息来决定当下交易的错误；本工坊所有信号只用 t 及之前的收盘价，并在 t+1 开盘成交。',
  'Fee Drag':
    '手续费与滑点按成交额反复扣除形成的累计拖累，换手越高、交易越频繁，对复利的侵蚀就越大。',
  '盈亏比':
    '所有盈利交易的净利润总和除以所有亏损交易的净亏损绝对值；大于 1 表示赚的比亏的多。',
  '换手率':
    '累计成交名义金额除以初始本金，用来衡量策略交易有多频繁，也是手续费拖累的主要来源。',
  '年化收益率':
    '把区间总收益按复利折算成一年的收益率（CAGR），便于横向比较不同长度的回测样本。',
  'bps':
    '基点（basis point），1 bps = 0.01%。手续费、滑点和基差通常都用 bps 表示。',
};

function usd(v) {
  if (!Number.isFinite(v)) return '—';
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function pct(v, digits = 2) {
  if (!Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

function bps(v, digits = 1) {
  if (!Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)} bps`;
}

function lastPointValue(series) {
  if (!Array.isArray(series) || series.length === 0) return NaN;
  const last = series[series.length - 1];
  return Array.isArray(last) ? last[1] : NaN;
}

/** Efficiency ratio: |net move| / summed absolute bar moves. Higher = trendier. */
export function trendStrength(bars) {
  if (!Array.isArray(bars) || bars.length < 2) return 0;
  const closes = bars.map((b) => Number(b[4])).filter(Number.isFinite);
  if (closes.length < 2) return 0;
  let path = 0;
  for (let i = 1; i < closes.length; i += 1) path += Math.abs(closes[i] - closes[i - 1]);
  if (path <= 0) return 0;
  return Math.min(1, Math.abs(closes[closes.length - 1] - closes[0]) / path);
}

export function stage1Callouts({ result }) {
  const out = [];
  if (!result) return out;
  const m = result.metrics;
  const b = result.extras?.benchmarks || {};
  const frLast = lastPointValue(b.frictionless);
  const bhLast = lastPointValue(b.buy_hold);
  const finalEq = m.final_equity;
  const frictionCost = Number.isFinite(frLast) ? frLast - finalEq : NaN;

  if (m.fee_drag_pct > 0.25 || result.fee_bps + result.slippage_bps >= 20 || m.turnover_ratio > 2) {
    out.push({
      tone: 'warn',
      title: '手续费复利拖累',
      html: `当前累计 <button type="button" class="term" data-term="Fee Drag">Fee Drag</button> 为 <strong>${m.fee_drag_pct.toFixed(2)}%</strong>（手续费 ${result.fee_bps} bps + <button type="button" class="term" data-term="滑点">滑点</button> ${result.slippage_bps} bps，换手 ${m.turnover_ratio.toFixed(2)} 倍）。每次买入都会被抽走一小块本金，长期复利会把这些碎片放大；对照“无摩擦基准”，当前摩擦成本约为 ${usd(frictionCost)}。`,
    });
  } else {
    out.push({
      tone: 'info',
      title: '定投如何摊薄成本',
      html: `每 ${result.params.interval_bars} 根 K 线投入 ${usd(result.params.amount_per_buy)}，累计投入 ${usd(b.total_invested ?? 0)}。固定金额在低价时买到更多份额、高价时买到更少份额，从而摊平平均成本；当前 <button type="button" class="term" data-term="Fee Drag">Fee Drag</button> 仅 ${m.fee_drag_pct.toFixed(2)}%。`,
    });
  }

  if (Number.isFinite(bhLast)) {
    const diff = finalEq - bhLast;
    out.push({
      tone: diff >= 0 ? 'info' : 'warn',
      title: '定投 vs 一次性买入',
      html: `定投终值 ${usd(finalEq)}，一次性买入基准 ${usd(bhLast)}（差 ${usd(diff)}）。一次性买入在第一根 K 线开盘就押注全部本金，涨市弹性更大、跌市回撤更深；定投用时间换平滑，<button type="button" class="term" data-term="最大回撤">最大回撤</button> 为 ${m.max_drawdown_pct.toFixed(2)}%。`,
    });
  }

  return out.slice(0, 2);
}

export function stage2Callouts({ result, dcaResult, strategy, config, trendRatio }) {
  const out = [];
  if (!result) return out;
  const m = result.metrics;
  const dcaM = dcaResult?.metrics;
  const trendPct = Number.isFinite(trendRatio) ? trendRatio * 100 : 0;
  const vsDca = dcaM ? m.total_return_pct - dcaM.total_return_pct : null;

  if (m.fee_drag_pct > 0.6 || result.fee_bps + result.slippage_bps >= 20 || m.turnover_ratio > 5) {
    out.push({
      tone: 'warn',
      title: '摩擦成本正在吃掉信号收益',
      html: `当前累计 <button type="button" class="term" data-term="Fee Drag">Fee Drag</button> 为 <strong>${m.fee_drag_pct.toFixed(2)}%</strong>，换手 ${m.turnover_ratio.toFixed(2)} 倍，累计手续费 ${usd(m.total_fees)}，共 ${m.num_trades} 笔交易。手续费 ${result.fee_bps} bps 与滑点 ${result.slippage_bps} bps 会在每次进出场时重复扣除，信号越频繁、衰减越快。`,
    });
  }

  if (strategy === 'bollinger') {
    if (trendRatio >= 0.16) {
      out.push({
        tone: 'warn',
        title: '强趋势中均值回归容易流血',
        html: `本区间趋势效率约 ${trendPct.toFixed(0)}%（越高越单边）。布林带策略在价格跌破下轨时买入，但强趋势里价格可以沿着下轨持续下行，直到触发 ${config.params.stop_loss_pct > 0 ? `${config.params.stop_loss_pct}% 止损` : '中轨回归'}才离场，表现为“接飞刀”；当前策略收益 ${pct(m.total_return_pct)}${vsDca !== null ? `，相对定投基准 ${pct(vsDca)}` : ''}。`,
      });
    } else {
      out.push({
        tone: 'info',
        title: '震荡市里的均值回归',
        html: `本区间趋势效率约 ${trendPct.toFixed(0)}%，价格更多在区间内来回摆动。布林带在下轨下方买入、回到中轨卖出，赚的是波动回归的钱；当前 <button type="button" class="term" data-term="最大回撤">最大回撤</button> ${m.max_drawdown_pct.toFixed(2)}%，胜率 ${m.win_rate_pct.toFixed(1)}%。`,
      });
    }
    if (config.params.stop_loss_pct === 0) {
      out.push({
        tone: 'warn',
        title: '止损关闭后的尾部风险',
        html: '止损设为 0 表示关闭收盘价止损。均值回归最怕单边趋势，没有止损时亏损可能一直拖到中轨回归，建议打开并对比回撤变化。',
      });
    }
  } else {
    if (trendRatio >= 0.16) {
      out.push({
        tone: 'info',
        title: '单边趋势是双均线的朋友',
        html: `本区间趋势效率约 ${trendPct.toFixed(0)}%，快线 ${config.params.fast} 在慢线 ${config.params.slow} 上方时保持满仓，趋势延续阶段能吃到主升段；当前策略收益 ${pct(m.total_return_pct)}${vsDca !== null ? `，相对定投基准 ${pct(vsDca)}` : ''}。`,
      });
    } else {
      out.push({
        tone: 'warn',
        title: '震荡市里的反复打脸',
        html: `本区间趋势效率仅约 ${trendPct.toFixed(0)}%，快慢均线频繁交叉会制造假信号。${config.params.cooldown_bars === 0 ? '当前<button type="button" class="term" data-term="冷却期">冷却期</button>为 0，' : `当前冷却期 ${config.params.cooldown_bars} 根，`}共产生 ${m.num_trades} 笔交易、手续费 ${usd(m.total_fees)}，提高冷却期或放慢均线可减少无效换手。`,
      });
    }
  }

  if (out.length === 0) {
    out.push({
      tone: 'info',
      title: '信号只用过去，成交在下一根开盘',
      html: `所有指标只读取 t 及之前的收盘价，信号在 t 收盘生成并于 t+1 开盘成交，避免<button type="button" class="term" data-term="未来函数">未来函数</button>。当前夏普比率 ${m.sharpe.toFixed(2)}，换手 ${m.turnover_ratio.toFixed(2)} 倍。`,
    });
  }

  return out.slice(0, 3);
}

export function stage3Callouts({ result, config, stressOn }) {
  const out = [];
  if (!result) return out;
  const m = result.metrics;
  const ex = result.extras || {};
  const safety = ex.margin_safety || { min_margin_ratio_pct: null, liquidated: false, maintenance_pct: 0.5 };
  const hasMargin = typeof safety.min_margin_ratio_pct === 'number' && Number.isFinite(safety.min_margin_ratio_pct);
  const marginText = hasMargin ? `${safety.min_margin_ratio_pct.toFixed(2)}%` : '—';
  const totalFunding = Number.isFinite(ex.total_funding) ? ex.total_funding : 0;
  const shift = config.params.funding_shift;
  const notional = ex.notional || 0;
  const marginUsedPct = result.initial_capital > 0 ? (notional / config.params.perp_leverage / result.initial_capital) * 100 : 0;

  if (stressOn || shift < 0 || totalFunding < 0) {
    out.push({
      tone: 'danger',
      title: '负费率反噬：资金费在流血',
      html: `压力测试把每 8 小时 <button type="button" class="term" data-term="资金费率">资金费率</button> 下移 ${bps(shift * 10000)}，累计资金费变成 ${usd(totalFunding)}。空头在负费率环境里要持续向多头付款，套利 Carry 由正转负；同时<button type="button" class="term" data-term="基差">基差</button>一旦走阔，两条腿的浮亏还会压缩保证金安全垫，形成“资金费流血 + 基差风险”的双重挤压。`,
    });
  } else if (totalFunding > 0) {
    out.push({
      tone: 'info',
      title: '正费率下的 Carry 从哪里来',
      html: `累计资金费 ${usd(totalFunding)}，策略净年化 ${pct(m.cagr_pct)}。现货多头与永续空头保持<button type="button" class="term" data-term="Delta中性">Delta中性</button>，标的价格方向被对冲，收益主要来自空头收取的资金费减去手续费与滑点；但基差变化仍会改变保证金占用，需要关注维持线。`,
    });
  } else {
    out.push({
      tone: 'warn',
      title: '资金费不足以覆盖成本',
      html: `累计资金费 ${usd(totalFunding)}，而手续费合计 ${usd(m.total_fees)}。当资金费收入低于开平仓与滑点成本时，套利组合会净亏损；可以降低费率、减少换手或寻找更高正费率的时段。`,
    });
  }

  if (!hasMargin) {
    out.push({
      tone: 'info',
      title: '尚未形成保证金观测',
      html: '当前数据集不足两根 K 线或开仓价无效，引擎按持有现金处理，不输出保证金率。换用 1h 或 4h 且带资金费的样本即可观察保证金安全垫。',
    });
  } else if (config.params.perp_leverage > 5) {
    out.push({
      tone: 'danger',
      title: '杠杆超过 5x 的保证金警告',
      html: `当前永续杠杆 ${config.params.perp_leverage.toFixed(1)}x，单腿名义本金 ${usd(notional)}，保证金占用约 ${marginUsedPct.toFixed(1)}%，最低保证金率 ${marginText}（维持线 ${safety.maintenance_pct}%）。杠杆越高，基差轻微反向波动就可能触发追保或强平。`,
    });
  } else if (safety.liquidated) {
    out.push({
      tone: 'danger',
      title: '触及维持保证金线',
      html: `最低保证金率 ${marginText} 已不高于维持线 ${safety.maintenance_pct}%，当前情景会触发强平风险。降低杠杆或提高本金可以加厚安全垫。`,
    });
  } else if (safety.min_margin_ratio_pct < 10) {
    out.push({
      tone: 'warn',
      title: '保证金缓冲偏薄',
      html: `最低保证金率 ${marginText}，距离 ${safety.maintenance_pct}% 的维持线并不宽裕；基差波动会直接反映在保证金率上，考虑把杠杆降到 5x 以下。`,
    });
  } else {
    out.push({
      tone: 'info',
      title: '保证金安全垫',
      html: `最低保证金率 ${marginText}，高于维持线 ${safety.maintenance_pct}%；当前杠杆 ${config.params.perp_leverage.toFixed(1)}x，保证金占用 ${marginUsedPct.toFixed(1)}%。保持 <button type="button" class="term" data-term="最大回撤">最大回撤</button> ${m.max_drawdown_pct.toFixed(2)}% 可接受，再尝试提高杠杆。`,
    });
  }

  return out.slice(0, 3);
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function stage4Callouts({
  mode,
  paperStatus,
  risk = null,
  positions = [],
  guardrails = [],
  capital = 10000,
  profileName = 'Toutais',
} = {}) {
  const r =
    risk && typeof risk === 'object'
      ? {
          maxPosPct: Number.isFinite(risk.maxPosPct) ? risk.maxPosPct : 25,
          maxDdPct: Number.isFinite(risk.maxDdPct) ? risk.maxDdPct : 15,
          feeBps: Number.isFinite(risk.feeBps) ? risk.feeBps : 10,
          slipBps: Number.isFinite(risk.slipBps) ? risk.slipBps : 5,
        }
      : { maxPosPct: 25, maxDdPct: 15, feeBps: 10, slipBps: 5 };
  const baseCapital = Number.isFinite(capital) && capital > 0 ? capital : 10000;
  const safeProfileName =
    escapeHtml(String(profileName ?? '').trim().slice(0, 24)) || 'Toutais';
  const maxExposure = (baseCapital * r.maxPosPct) / 100;
  const openPositions = Array.isArray(positions) ? positions : [];
  const logs = Array.isArray(guardrails) ? guardrails : [];
  const openNotional = openPositions.reduce(
    (sum, item) => sum + (Number(item?.notional) || 0),
    0,
  );
  const intercepts = logs.filter((entry) => entry && entry.tone === 'danger').length;
  const warnings = logs.filter((entry) => entry && entry.tone === 'warn').length;
  const overLimit = openPositions.length > 0 && openNotional > maxExposure + 1e-9;
  const usagePct = maxExposure > 0 ? (openNotional / maxExposure) * 100 : 0;

  let riskTone = 'info';
  if (overLimit) riskTone = 'danger';
  else if (warnings > 0 || intercepts > 0) riskTone = 'warn';

  let positionSentence;
  if (openPositions.length === 0) {
    positionSentence = `当前无模拟持仓；单笔/累计名义上限为 ${usd(maxExposure)}（本金 ${usd(baseCapital)} 的 ${r.maxPosPct}%），回撤警戒线 ${r.maxDdPct}%，默认成本 ${r.feeBps}/${r.slipBps} bps。`;
  } else {
    positionSentence = `当前 ${openPositions.length} 笔模拟持仓，累计名义 ${usd(openNotional)}，占仓位上限 ${usagePct.toFixed(0)}%（上限 ${usd(maxExposure)}，本金 ${r.maxPosPct}%）；回撤警戒线 ${r.maxDdPct}%，默认成本 ${r.feeBps}/${r.slipBps} bps。`;
  }
  const guardrailSentence =
    logs.length === 0
      ? '护栏日志尚未记录事件。'
      : `护栏日志共 ${logs.length} 条记录，其中拦截 ${intercepts} 次、警告 ${warnings} 次。`;
  const lastDanger = [...logs].reverse().find((entry) => entry && entry.tone === 'danger');
  const dangerSentence = lastDanger
    ? ` 最近一次拦截：${escapeHtml(String(lastDanger.text || '').slice(0, 90))}。`
    : '';

  const engineConnected = mode === 'tauri' || mode === 'connected';
  const statusLine = `模拟盘状态：${paperStatus?.phase || 'phase_2_planned'}，运行中：${
    paperStatus?.running ? '是' : '否'
  }，主机 ${paperStatus?.host || 'Toutais-Linux'}。`;
  let modeTitle = '当前离线教学模式';
  let modeHtml =
    '当前页面通过内置教学样本计算，所有回测与图表都在浏览器本地完成；“获取最新数据”需要启动本地 Python 引擎（例如 uv run python -m engine.server）或使用已连接引擎的 Tauri 桌面端后才会启用。';
  if (mode === 'tauri') {
    modeTitle = '桌面引擎已连接';
    modeHtml = `${statusLine}桌面引擎已连接：可以调用 Tauri 原生 qa_fetch_market 获取最新行情，或继续使用内置教学样本做离线回测。`;
  } else if (mode === 'connected') {
    modeTitle = '本地引擎已连接';
    modeHtml = `${statusLine}可以调用 /api/fetch 获取最新行情，或继续使用内置教学样本做离线回测。`;
  }

  const callouts = [
    {
      tone: riskTone,
      title: overLimit ? '仓位已超过档案上限' : '当前执行风险与仓位护栏',
      html: `${positionSentence} ${guardrailSentence}${dangerSentence} 以上阈值来自 ${safeProfileName} 量化档案的风险纪律设置，改动会即时作用于模拟下单与基准回撤检查。`,
    },
    {
      tone: 'info',
      title: '桌面端与服务器如何分工',
      html: `Phase 1 用 Tauri 2 把工作台打包到 Toutais-Mac 与 Toutais-PC，前端继续复用这套零打包 ES 模块，通过本地 <code>invoke()</code> IPC 读写缓存；Phase 2 把模拟盘守护进程放到 Toutais-Linux，独立运行并输出 <code>/api/paper/status</code>。Linux 侧限制在 2 vCPU / 2 GiB 以内，并且不在服务器上编译 Rust，避免把构建负担带上生产机。`,
    },
    {
      tone: engineConnected ? 'info' : 'warn',
      title: modeTitle,
      html: modeHtml,
    },
  ];
  return callouts;
}
