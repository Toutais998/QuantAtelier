#!/usr/bin/env python3
"""Generate deterministic figures and companion GIFs for the QuantAtelier book.

Run from the repository root:

    uv run --with matplotlib --with pillow python Docs/tex/generate_figures.py

All figures use the deterministic teaching fixtures under ``data/fixtures`` and
the real ``engine.simulator.simulate`` implementation.  Outputs are written to
``Docs/tex/assets/`` (figure PDFs plus two GIF animations).
"""

from __future__ import annotations

from datetime import datetime, timezone
from fractions import Fraction
import io
import json
import math
from pathlib import Path
import sys
import warnings

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
from matplotlib import dates as mdates
from matplotlib import font_manager, ft2font
from matplotlib.gridspec import GridSpec, GridSpecFromSubplotSpec
from matplotlib.patches import Rectangle
from matplotlib.text import Text
import numpy as np
from PIL import Image

# ---------------------------------------------------------------------------
# Paths and simulator import
# ---------------------------------------------------------------------------

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from engine.simulator import simulate  # noqa: E402

FIXTURES = REPO_ROOT / "data" / "fixtures"
ASSETS = HERE / "assets"

# ---------------------------------------------------------------------------
# Palette (restrained ledger tones)
# ---------------------------------------------------------------------------

INK = "#161A1D"
INK_SOFT = "#4A545C"
MUTED = "#737D85"
GRID = "#E3E6E8"
PANEL = "#F6F8F9"
ACCENT = "#1C5D99"       # ledger blue
ACCENT_LIGHT = "#E7F0F8"
GREEN = "#157F56"        # up / long / positive
GREEN_LIGHT = "#E4F2EC"
RED = "#B03A2E"          # down / short / danger
RED_LIGHT = "#F8E8E5"
AMBER = "#B86B14"        # warning / secondary series
AMBER_LIGHT = "#FBF1E4"
SLATE = "#5B6770"

# ---------------------------------------------------------------------------
# Font configuration and missing-glyph assertions
# ---------------------------------------------------------------------------

CJK_CANDIDATES = [
    "Hiragino Sans GB",
    "STHeiti",
    "Heiti SC",
    "Songti SC",
    "PingFang SC",
    "Microsoft YaHei",
    "SimHei",
    "SimSun",
    "KaiTi",
]

_FONT_NAME: str | None = None
_FONT_PATH: str | None = None
_FONT_CMAP: dict[int, int] | None = None


def configure_fonts() -> tuple[str, str]:
    """Pick an explicit cross-platform CJK font with fallback validation."""
    global _FONT_NAME, _FONT_PATH, _FONT_CMAP

    probe = (
        "量化交易入门订单簿买卖价差滑点手续费资金费率基差保证金杠杆强平"
        "期现套利双均线布林带趋势震荡回测过拟合样本内外未来函数执行回放"
        "剧场资产权益曲线最大回撤提示注意练习定义图表面板收盘开盘成交"
    )
    chosen_name = None
    chosen_path = None
    chosen_cmap = None
    for name in CJK_CANDIDATES:
        try:
            path = font_manager.findfont(
                font_manager.FontProperties(family=name),
                fallback_to_default=False,
            )
        except Exception:
            continue
        if not path or not Path(path).exists():
            continue
        try:
            face = ft2font.FT2Font(path)
            cmap = face.get_charmap()
        except Exception:
            continue
        if all(ord(ch) in cmap for ch in probe):
            chosen_name, chosen_path, chosen_cmap = name, path, cmap
            break
    if chosen_name is None or chosen_path is None or chosen_cmap is None:
        raise RuntimeError(
            "No suitable CJK font found from candidates: " + ", ".join(CJK_CANDIDATES)
        )

    plt.rcParams.update(
        {
            "font.family": "sans-serif",
            "font.sans-serif": [chosen_name, "DejaVu Sans"],
            "axes.unicode_minus": False,
            # Hiragino Sans GB is a CFF-flavoured .ttc; Type 3 embeds reliable
            # vector outlines in matplotlib PDFs (Type 42 mis-maps its glyphs).
            "pdf.fonttype": 3,
            "ps.fonttype": 3,
            "font.size": 9.5,
            "axes.titlesize": 10.5,
            "axes.titleweight": "bold",
            "axes.labelsize": 9.2,
            "xtick.labelsize": 8.2,
            "ytick.labelsize": 8.2,
            "legend.fontsize": 8.4,
            "axes.edgecolor": MUTED,
            "axes.linewidth": 0.7,
            "axes.labelcolor": INK,
            "text.color": INK,
            "xtick.color": INK_SOFT,
            "ytick.color": INK_SOFT,
            "axes.grid": True,
            "grid.color": GRID,
            "grid.linewidth": 0.65,
            "grid.alpha": 0.9,
            "axes.axisbelow": True,
            "axes.spines.top": False,
            "axes.spines.right": False,
            "legend.frameon": False,
            "figure.facecolor": "white",
            "savefig.facecolor": "white",
        }
    )
    _FONT_NAME = chosen_name
    _FONT_PATH = chosen_path
    _FONT_CMAP = chosen_cmap
    return chosen_name, chosen_path


def assert_no_missing_glyphs(fig: plt.Figure) -> None:
    """Fail loudly if any visible Text artist contains an unsupported glyph."""
    if _FONT_CMAP is None:
        raise RuntimeError("configure_fonts() must be called first")
    missing: dict[str, list[str]] = {}
    for artist in fig.findobj(Text):
        if not artist.get_visible():
            continue
        string = artist.get_text()
        if not string:
            continue
        for ch in string:
            if ch in "\n\r\t ":
                continue
            if ord(ch) not in _FONT_CMAP:
                missing.setdefault(ch, []).append(string)
    if missing:
        details = "; ".join(
            f"U+{ord(ch):04X} {ch!r} in {strings[0]!r}"
            for ch, strings in sorted(missing.items())
        )
        raise AssertionError(f"Missing glyphs in figure text: {details}")


def save_pdf(fig: plt.Figure, filename: str) -> Path:
    """Validate text coverage and write a vector PDF with embedded fonts."""
    fig.canvas.draw()
    assert_no_missing_glyphs(fig)
    out = ASSETS / filename
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        fig.savefig(
            out,
            format="pdf",
            bbox_inches="tight",
            pad_inches=0.04,
            metadata={
                "Creator": "QuantAtelier generate_figures.py",
                "CreationDate": datetime(2026, 1, 1),
            },
        )
    for warning in caught:
        message = str(warning.message)
        if "Glyph" in message or "missing from font" in message:
            raise AssertionError(f"Matplotlib glyph warning for {filename}: {message}")
    plt.close(fig)
    return out


# ---------------------------------------------------------------------------
# Data / simulation helpers
# ---------------------------------------------------------------------------


def load_dataset(dataset_id: str) -> dict:
    with (FIXTURES / f"{dataset_id}.json").open(encoding="utf-8") as handle:
        return json.load(handle)


def run_sim(
    dataset: dict,
    strategy: str,
    params: dict | None = None,
    *,
    fee_bps: float = 10.0,
    slippage_bps: float = 5.0,
    initial_capital: float = 10000.0,
) -> dict:
    response = {
        "strategy": strategy,
        "dataset_id": dataset["dataset_id"],
        "params": params or {},
        "initial_capital": initial_capital,
        "fee_bps": fee_bps,
        "slippage_bps": slippage_bps,
    }
    return simulate(dataset, response)


def utc_naive(ms: float) -> datetime:
    return datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc).replace(tzinfo=None)


def date_nums(times_ms: list[float]) -> np.ndarray:
    return np.array([mdates.date2num(utc_naive(t)) for t in times_ms], dtype=float)


def equity_array(response: dict) -> tuple[list[float], np.ndarray]:
    times = [point[0] for point in response["equity"]]
    values = np.array([point[1] for point in response["equity"]], dtype=float)
    return times, values


def fill_fee_by_bar(response: dict, times: list[float]) -> np.ndarray:
    index = {t: i for i, t in enumerate(times)}
    fees = np.zeros(len(times), dtype=float)
    for fill in response["fills"]:
        if fill["t"] in index:
            fees[index[fill["t"]]] += float(fill["fee"])
    return fees


def apply_date_axis(ax: plt.Axes, span_days: float) -> None:
    if span_days <= 2.0:
        fmt = "%m-%d %H:%M"
    elif span_days < 180.0:
        fmt = "%m-%d"
    else:
        fmt = "%Y-%m"
    ax.xaxis.set_major_locator(mdates.AutoDateLocator(minticks=3, maxticks=7))
    ax.xaxis.set_major_formatter(mdates.DateFormatter(fmt))


def plot_candles(
    ax: plt.Axes,
    bars: list[list[float]],
    *,
    width_frac: float = 0.62,
    alpha: float = 1.0,
    zorder: int = 3,
) -> np.ndarray:
    """Draw OHLC candlesticks on a date axis; returns numeric x positions."""
    x = date_nums([bar[0] for bar in bars])
    if len(x) > 1:
        spacing = float(np.median(np.diff(x)))
    else:
        spacing = 1.0 / 24.0
    width = spacing * width_frac
    for xi, bar in zip(x, bars):
        _, open_, high, low, close = bar[0], bar[1], bar[2], bar[3], bar[4]
        color = GREEN if close >= open_ else RED
        ax.vlines(xi, low, high, color=color, linewidth=0.85, alpha=alpha, zorder=zorder)
        body_low = min(open_, close)
        body_height = abs(close - open_)
        if body_height <= 1e-12:
            body_height = max((high - low) * 0.006, 1e-9)
            body_low -= body_height / 2.0
        ax.add_patch(
            Rectangle(
                (xi - width / 2.0, body_low),
                width,
                body_height,
                facecolor=color if close >= open_ else "white",
                edgecolor=color,
                linewidth=0.85,
                alpha=alpha,
                zorder=zorder + 1,
            )
        )
        if close < open_:
            ax.add_patch(
                Rectangle(
                    (xi - width / 2.0, body_low),
                    width,
                    body_height,
                    facecolor=color,
                    edgecolor=color,
                    linewidth=0.0,
                    alpha=alpha,
                    zorder=zorder + 2,
                )
            )
    return x


def legend_line(ax: plt.Axes, color: str, label: str, **kwargs):
    (line,) = ax.plot([], [], color=color, label=label, **kwargs)
    return line


# ---------------------------------------------------------------------------
# CONTRACT §4.5 split computation (computed directly from response equity/fills)
# ---------------------------------------------------------------------------


def _window_max_drawdown_pct(start_equity: float, values: list[float]) -> float:
    peak = start_equity
    max_dd = 0.0
    for value in values:
        if value > peak:
            peak = value
        if peak > 0:
            max_dd = max(max_dd, (peak - value) / peak * 100.0)
    return max_dd


def _window_sharpe(
    equity: list[float],
    start_index: int,
    end_index_inclusive: int,
    bar_hours: float,
    window_start_equity: float,
) -> float:
    if window_start_equity <= 0:
        return 0.0
    returns: list[float] = []
    for i in range(start_index, end_index_inclusive + 1):
        if i <= 0:
            continue
        prev = equity[i - 1]
        returns.append(0.0 if prev == 0 else equity[i] / prev - 1.0)
    if len(returns) < 2:
        return 0.0
    mean = sum(returns) / len(returns)
    variance = sum((r - mean) ** 2 for r in returns) / (len(returns) - 1)
    if variance <= 0:
        return 0.0
    std = math.sqrt(variance)
    if std == 0:
        return 0.0
    return mean / std * math.sqrt(365.25 * 24.0 / bar_hours)


def _window_cagr_pct(
    start_equity: float,
    final_equity: float,
    t_start: float,
    t_end: float,
) -> float:
    years = (float(t_end) - float(t_start)) / (365.25 * 86400.0 * 1000.0)
    if years <= 0:
        return 0.0
    if final_equity <= 0:
        return -100.0
    if start_equity <= 0:
        return 0.0
    ratio = final_equity / start_equity
    return (ratio ** (1.0 / years) - 1.0) * 100.0


def compute_split_summary(
    response: dict,
    bars: list[list[float]],
    split_ratio: float = 0.65,
) -> dict:
    """Compute the In-Sample / Out-of-Sample partition per CONTRACT §4.5.

    The split is a reporting partition over the uninterrupted simulation.
    Use an exact rational for ``1 - split_ratio`` so a clean number such as
    0.65 does not get truncated by binary floating point.
    """
    n = len(bars)
    split_idx = int(Fraction(n) * (1 - Fraction(str(split_ratio))))
    if split_idx < 2 or n - split_idx < 2:
        raise ValueError("insufficient bars for split")

    times = [bar[0] for bar in bars]
    equity = [point[1] for point in response["equity"]]
    initial = float(response["initial_capital"])
    bar_hours = {
        "15m": 0.25,
        "1h": 1.0,
        "4h": 4.0,
        "1d": 24.0,
    }[response["timeframe"]]

    in_start = initial
    in_end = equity[split_idx - 1]
    out_start = equity[split_idx - 1]
    out_end = equity[-1]

    in_total = (in_end / in_start - 1.0) * 100.0 if in_start > 0 else 0.0
    out_total = (out_end / out_start - 1.0) * 100.0 if out_start > 0 else 0.0

    in_mdd = _window_max_drawdown_pct(in_start, equity[:split_idx])
    out_mdd = _window_max_drawdown_pct(out_start, equity[split_idx:])

    in_sharpe = _window_sharpe(equity, 1, split_idx - 1, bar_hours, in_start)
    out_sharpe = _window_sharpe(equity, split_idx, n - 1, bar_hours, out_start)

    in_cagr = _window_cagr_pct(in_start, in_end, times[0], times[split_idx - 1])
    out_cagr = _window_cagr_pct(out_start, out_end, times[split_idx], times[-1])

    in_end_t = times[split_idx - 1]
    out_start_t = times[split_idx]
    trades = response["trades"]
    in_trades = sum(1 for tr in trades if tr.get("entry_t", 0) <= in_end_t)
    out_trades = sum(1 for tr in trades if tr.get("entry_t", 0) >= out_start_t)

    degradation = in_total - out_total
    overfit = (in_total > 0 and out_total < 0) or degradation >= 20.0

    return {
        "split_ratio": split_ratio,
        "split_index": split_idx,
        "bar_count": n,
        "in_sample": {
            "total_return_pct": in_total,
            "cagr_pct": in_cagr,
            "max_drawdown_pct": in_mdd,
            "sharpe": in_sharpe,
            "num_trades": in_trades,
            "bar_count": split_idx,
        },
        "out_of_sample": {
            "total_return_pct": out_total,
            "cagr_pct": out_cagr,
            "max_drawdown_pct": out_mdd,
            "sharpe": out_sharpe,
            "num_trades": out_trades,
            "bar_count": n - split_idx,
        },
        "degradation_pct": degradation,
        "overfit_flag": overfit,
    }


# ---------------------------------------------------------------------------
# Figure 1: candlestick anatomy + order book spread + slippage impact
# ---------------------------------------------------------------------------


def make_fig01() -> None:
    dataset = load_dataset("BTCUSDT_1h")
    bars = dataset["bars"][:11]

    fig = plt.figure(figsize=(7.4, 5.85))
    gs = GridSpec(
        2,
        2,
        figure=fig,
        height_ratios=[1.15, 1.0],
        width_ratios=[1.28, 0.92],
        hspace=0.44,
        wspace=0.28,
        left=0.07,
        right=0.985,
        top=0.825,
        bottom=0.085,
    )

    # Panel A: candlestick anatomy
    ax_a = fig.add_subplot(gs[0, 0])
    x = plot_candles(ax_a, bars)
    ax_a.set_title("A · K 线解剖（BTCUSDT 1h）", loc="left", pad=10)
    ax_a.set_ylabel("价格（USDT）")
    ax_a.set_ylim(39550, 43450)
    ax_a.xaxis.set_major_locator(mdates.HourLocator(interval=2))
    ax_a.xaxis.set_major_formatter(mdates.DateFormatter("%H:%M"))

    idx = 5
    bar = bars[idx]
    xb = x[idx]
    spacing_a = float(np.median(np.diff(x)))
    _, open_, high, low, close = bar[0], bar[1], bar[2], bar[3], bar[4]
    mid_body = (open_ + close) / 2.0
    arrow_style = dict(arrowstyle="-", color=INK_SOFT, lw=0.75, shrinkA=2, shrinkB=2)
    bbox_style = dict(boxstyle="round,pad=0.2", fc="white", ec="none", alpha=0.9)

    ax_a.set_xlim(x[0] - spacing_a * 2.7, x[-1] + spacing_a * 3.1)
    ax_a.annotate(
        "最高价 High",
        xy=(xb, high),
        xytext=(xb + spacing_a * 0.95, high + 250),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="left",
        va="center",
    )
    ax_a.annotate(
        "最低价 Low",
        xy=(xb, low),
        xytext=(xb + spacing_a * 0.95, low - 470),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="left",
        va="center",
    )
    ax_a.annotate(
        "开盘价 Open",
        xy=(xb, open_),
        xytext=(xb + spacing_a * 0.95, open_ + 130),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="left",
        va="center",
    )
    ax_a.annotate(
        "收盘价 Close",
        xy=(xb, close),
        xytext=(xb + spacing_a * 0.95, close - 260),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="left",
        va="center",
    )
    ax_a.annotate(
        "实体",
        xy=(xb - spacing_a * 0.28, mid_body),
        xytext=(xb - spacing_a * 0.95, mid_body - 290),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="right",
        va="center",
    )
    ax_a.annotate(
        "上影线",
        xy=(xb, (high + open_) / 2.0),
        xytext=(xb - spacing_a * 0.95, high + 250),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="right",
        va="center",
    )
    ax_a.annotate(
        "下影线",
        xy=(xb, (low + close) / 2.0),
        xytext=(xb - spacing_a * 0.95, low - 470),
        fontsize=7.9,
        arrowprops=arrow_style,
        bbox=bbox_style,
        ha="right",
        va="center",
    )


    # Panel B: order book ladder / bid-ask spread
    ax_b = fig.add_subplot(gs[0, 1])
    ask_levels = [(60010, 2.0), (60020, 2.0), (60040, 2.0)]
    bid_levels = [(59990, 2.0), (59980, 3.0), (59960, 4.0)]
    for price, qty in ask_levels:
        ax_b.barh(price, qty, height=11.0, color=RED, alpha=0.82, edgecolor="none")
        ax_b.text(qty + 0.08, price, f"{price:,} · {qty:.0f} BTC", va="center", fontsize=7.5, color=INK_SOFT)
    for price, qty in bid_levels:
        ax_b.barh(price, qty, height=11.0, color=GREEN, alpha=0.82, edgecolor="none")
        ax_b.text(qty + 0.08, price, f"{price:,} · {qty:.0f} BTC", va="center", fontsize=7.5, color=INK_SOFT)
    ax_b.axhspan(59990, 60010, color=ACCENT_LIGHT, alpha=0.75, zorder=0)
    ax_b.axhline(60000, color=ACCENT, lw=1.0, ls=(0, (4, 3)), zorder=1)
    ax_b.text(4.55, 60000, "中间价\n60,000", va="center", ha="right", fontsize=7.4, color=ACCENT, bbox=bbox_style)
    ax_b.set_xlim(0, 4.62)
    ax_b.set_ylim(59895, 60068)
    ax_b.set_yticks([59960, 59980, 59990, 60010, 60020, 60040])
    ax_b.set_yticklabels([f"{p:,}" for p in [59960, 59980, 59990, 60010, 60020, 60040]])
    ax_b.set_xlabel("挂单数量（BTC）")
    ax_b.set_ylabel("价格（USDT）")
    ax_b.set_title("B · 订单簿与买卖价差", loc="left", pad=10)
    ax_b.grid(axis="y", visible=False)
    ax_b.text(
        0.025,
        0.025,
        "买一 59,990 / 卖一 60,010\n价差 = 20 USDT = 3.33 bps（买盘档位示意）",
        transform=ax_b.transAxes,
        fontsize=7.2,
        va="bottom",
        ha="left",
        color=INK,
        bbox=dict(boxstyle="round,pad=0.28", fc="white", ec=GRID, lw=0.65, alpha=0.96),
    )

    # Panel C: slippage impact curve on the example ask ladder
    ax_c = fig.add_subplot(gs[1, :])
    asks = [(60010.0, 2.0), (60020.0, 2.0), (60040.0, 2.0)]
    mid = 60000.0
    sizes = np.linspace(0.02, 6.0, 400)
    vwaps = []
    for size in sizes:
        remaining = float(size)
        spent = 0.0
        for price, available in asks:
            take = min(remaining, available)
            spent += take * price
            remaining -= take
            if remaining <= 1e-12:
                break
        vwaps.append(spent / float(size))
    slip_bps = (np.array(vwaps) / mid - 1.0) * 10000.0
    total_cost_bps = slip_bps + 10.0

    ax_c.plot(sizes, slip_bps, color=ACCENT, lw=1.9, label="相对中间价滑点")
    ax_c.fill_between(sizes, 0, slip_bps, color=ACCENT_LIGHT, alpha=0.8)
    ax_c.plot(sizes, total_cost_bps, color=AMBER, lw=1.35, ls="--", label="叠加 Taker 手续费 10 bps")
    ax_c.axhline(10.0, color=AMBER, lw=0.8, ls=":", alpha=0.8)

    for tier in (2.0, 4.0):
        ax_c.axvline(tier, color=MUTED, lw=0.7, ls=":", alpha=0.8)
    ax_c.text(2.03, 0.45, "吃穿卖一", fontsize=7.5, color=MUTED)
    ax_c.text(4.03, 0.45, "吃穿卖二", fontsize=7.5, color=MUTED)

    size5 = 5.0
    remaining = size5
    spent = 0.0
    for price, available in asks:
        take = min(remaining, available)
        spent += take * price
        remaining -= take
    vwap5 = spent / size5
    slip5 = (vwap5 / mid - 1.0) * 10000.0
    ax_c.plot([size5], [slip5], marker="o", ms=5.2, color=ACCENT, mec="white", mew=1.0, zorder=5)
    ax_c.annotate(
        f"5 BTC：总金额 {spent:,.0f} USDT\n成交均价 {vwap5:,.0f} · 滑点 {slip5:.2f} bps\n加 10 bps 手续费 ≈ {slip5 + 10:.2f} bps",
        xy=(size5, slip5),
        xytext=(3.08, 11.8),
        fontsize=8.2,
        color=INK,
        arrowprops=dict(arrowstyle="-", color=INK_SOFT, lw=0.8),
        bbox=dict(boxstyle="round,pad=0.35", fc="white", ec=GRID, lw=0.7, alpha=0.97),
    )
    ax_c.set_xlim(0, 6.05)
    ax_c.set_ylim(0, 15.8)
    ax_c.set_xlabel("市价买单规模（BTC）")
    ax_c.set_ylabel("相对中间价成本（bps）")
    ax_c.set_title("C · 吃单滑点冲击曲线（卖盘 60,010 / 60,020 / 60,040 各 2 BTC，中间价 60,000）", loc="left", pad=10)
    ax_c.legend(loc="upper left", ncol=2, handlelength=1.8, columnspacing=1.2)

    fig.suptitle(
        "市场微观结构：K 线、订单簿价差与市价单滑点",
        fontsize=13.2,
        fontweight="bold",
        x=0.07,
        ha="left",
        y=0.985,
    )
    fig.text(
        0.07,
        0.925,
        "教学示例：1 bp = 0.01%；盘口数字沿用讲义 2.2 / 2.4 节示例 · 绿涨红跌，信号在收盘生成、下一根开盘成交",
        fontsize=8.0,
        color=INK_SOFT,
        ha="left",
    )
    save_pdf(fig, "fig01_kline_orderbook.pdf")


# ---------------------------------------------------------------------------
# Figure 2: gross vs net equity across timeframes (naive high-frequency Dual MA)
# ---------------------------------------------------------------------------


def make_fig02() -> dict:
    timeframes = [
        ("15m", 480, "5 天"),
        ("1h", 720, "30 天"),
        ("4h", 450, "75 天"),
        ("1d", 400, "400 天"),
    ]
    params = {"fast": 2, "slow": 5, "cooldown_bars": 0}
    stats: dict[str, dict] = {}

    fig = plt.figure(figsize=(7.4, 6.0))
    gs = GridSpec(
        2,
        2,
        figure=fig,
        hspace=0.5,
        wspace=0.22,
        left=0.08,
        right=0.985,
        top=0.81,
        bottom=0.13,
    )

    axes = []
    for pos, (tf, n_bars, span_label) in enumerate(timeframes):
        dataset_id = f"BTCUSDT_{tf}"
        dataset = load_dataset(dataset_id)
        gross = run_sim(dataset, "dual_ma", params, fee_bps=0.0, slippage_bps=0.0)
        net = run_sim(dataset, "dual_ma", params, fee_bps=10.0, slippage_bps=5.0)
        times, gross_eq = equity_array(gross)
        _, net_eq = equity_array(net)
        x = date_nums(times)
        span_days = (times[-1] - times[0]) / 86400000.0
        m_gross = gross["metrics"]
        m_net = net["metrics"]
        stats[tf] = {
            "bars": len(times),
            "days": span_days,
            "gross_return_pct": m_gross["total_return_pct"],
            "net_return_pct": m_net["total_return_pct"],
            "trades": m_net["num_trades"],
            "total_fees": m_net["total_fees"],
            "fee_drag_pct": m_net["fee_drag_pct"],
        }

        ax = fig.add_subplot(gs[pos // 2, pos % 2])
        axes.append(ax)
        ax.plot(x, gross_eq, color=SLATE, lw=1.55, ls="--", label="毛收益（0 费率 / 0 滑点）")
        ax.plot(x, net_eq, color=ACCENT, lw=1.7, label="净收益（Taker 10 bps + 滑点 5 bps）")
        ax.fill_between(x, net_eq, gross_eq, color=RED_LIGHT, alpha=0.75, linewidth=0)
        ax.axhline(10000, color=MUTED, lw=0.7, ls=":")
        apply_date_axis(ax, span_days)
        ax.set_title(
            f"{tf} · {len(times)} 根 / {span_label}",
            loc="left",
            fontsize=10.2,
            pad=7,
        )
        ax.set_ylabel("权益（USDT）")
        ax.text(
            0.03,
            0.95,
            f"毛 {m_gross['total_return_pct']:+.2f}% → 净 {m_net['total_return_pct']:+.2f}%\n"
            f"交易 {m_net['num_trades']} 笔 · 手续费 {m_net['total_fees']:,.0f} USDT\n"
            f"费率拖累 {m_net['fee_drag_pct']:.2f}% 本金",
            transform=ax.transAxes,
            va="top",
            ha="left",
            fontsize=7.8,
            color=INK,
            bbox=dict(boxstyle="round,pad=0.3", fc="white", ec=GRID, lw=0.65, alpha=0.95),
        )
        if pos == 0:
            legend_handles, legend_labels = ax.get_legend_handles_labels()

    fig.suptitle(
        "高频换手的费用幻觉：毛收益 vs 净收益（双均线 fast=2 / slow=5，BTCUSDT）",
        fontsize=12.8,
        fontweight="bold",
        x=0.06,
        ha="left",
        y=0.985,
    )
    fig.text(
        0.06,
        0.927,
        "四段样本为独立教学样本（起止日期不同）；红色区域 = 手续费与滑点吞掉的权益",
        fontsize=8.1,
        color=INK_SOFT,
        ha="left",
    )
    fig.text(
        0.06,
        0.9,
        "即使每笔交易只在 2/5 均线间频繁切换，15m / 1h / 4h 的净收益也被摩擦成本压到接近零。",
        fontsize=8.1,
        color=INK_SOFT,
        ha="left",
    )
    fig.legend(
        legend_handles,
        legend_labels,
        loc="lower center",
        ncol=2,
        bbox_to_anchor=(0.5, 0.018),
        handlelength=2.0,
        columnspacing=2.0,
        fontsize=8.1,
    )
    save_pdf(fig, "fig02_fee_drag.pdf")
    return stats


# ---------------------------------------------------------------------------
# Figure 3: Dual-MA CTA vs Bollinger mean reversion on the same dataset
# ---------------------------------------------------------------------------


def make_fig03() -> dict:
    dataset = load_dataset("BTCUSDT_1h")
    dual = run_sim(
        dataset,
        "dual_ma",
        {"fast": 20, "slow": 50, "cooldown_bars": 0},
        fee_bps=10.0,
        slippage_bps=5.0,
    )
    boll = run_sim(
        dataset,
        "bollinger",
        {"window": 20, "std_mult": 2.0, "stop_loss_pct": 5.0},
        fee_bps=10.0,
        slippage_bps=5.0,
    )

    times = [bar[0] for bar in dataset["bars"]]
    x = date_nums(times)
    dual_eq = equity_array(dual)[1]
    boll_eq = equity_array(boll)[1]
    dual_dd = np.array([point[1] for point in dual["drawdown"]], dtype=float)
    boll_dd = np.array([point[1] for point in boll["drawdown"]], dtype=float)
    span_days = (times[-1] - times[0]) / 86400000.0

    fig, (ax1, ax2) = plt.subplots(
        2,
        1,
        figsize=(7.4, 5.6),
        sharex=True,
        gridspec_kw={"height_ratios": [2.0, 1.1], "hspace": 0.18},
    )
    fig.subplots_adjust(left=0.09, right=0.985, top=0.81, bottom=0.09)

    ax1.plot(x, dual_eq, color=ACCENT, lw=1.8, label="双均线 CTA（fast=20 / slow=50）")
    ax1.plot(x, boll_eq, color=AMBER, lw=1.75, label="布林带均值回归（window=20 / 2σ / 止损 5%）")
    ax1.axhline(10000, color=MUTED, lw=0.75, ls=":")
    ax1.set_ylabel("权益（USDT）")
    ax1.set_ylim(7600, 16000)
    ax1.legend(loc="upper left", handlelength=2.0)
    ax1.set_title(
        "A · 同一段 BTCUSDT 1h：趋势策略顺风，均值回归逆风",
        loc="left",
        pad=9,
    )
    ax1.text(
        0.985,
        0.96,
        "双均线 CTA：" + f"{dual['metrics']['total_return_pct']:+.2f}%  ·  {dual['metrics']['num_trades']} 笔  ·  最大回撤 {dual['metrics']['max_drawdown_pct']:.1f}%\n"
        "布林带回归：" + f"{boll['metrics']['total_return_pct']:+.2f}%  ·  {boll['metrics']['num_trades']} 笔  ·  最大回撤 {boll['metrics']['max_drawdown_pct']:.1f}%",
        transform=ax1.transAxes,
        ha="right",
        va="top",
        fontsize=8.2,
        color=INK,
        bbox=dict(boxstyle="round,pad=0.35", fc="white", ec=GRID, lw=0.7, alpha=0.95),
    )
    ax1.grid(axis="x", visible=False)
    apply_date_axis(ax1, span_days)

    ax2.fill_between(x, dual_dd, 0, color=ACCENT, alpha=0.2)
    ax2.plot(x, dual_dd, color=ACCENT, lw=1.2, label="双均线回撤")
    ax2.fill_between(x, boll_dd, 0, color=AMBER, alpha=0.18)
    ax2.plot(x, boll_dd, color=AMBER, lw=1.2, label="布林带回撤")
    ax2.set_ylabel("回撤（%）")
    ax2.set_ylim(-27, 0)
    ax2.set_title("B · 回撤路径：同一行情中的状态冲突", loc="left", pad=7)
    ax2.legend(loc="lower left", ncol=2, handlelength=1.8)
    apply_date_axis(ax2, span_days)

    fig.suptitle(
        "趋势 vs 震荡：同一数据集上的双均线 CTA 与布林带均值回归",
        fontsize=12.8,
        fontweight="bold",
        x=0.075,
        ha="left",
        y=0.985,
    )
    fig.text(
        0.075,
        0.925,
        "BTCUSDT 1h · 720 根（2024-01-01 → 2024-01-31）· 初始 10,000 USDT · Taker 10 bps + 滑点 5 bps",
        fontsize=8.1,
        color=INK_SOFT,
        ha="left",
    )
    save_pdf(fig, "fig03_trend_vs_reversion.pdf")
    return {
        "dual_ma": {
            "total_return_pct": dual["metrics"]["total_return_pct"],
            "max_drawdown_pct": dual["metrics"]["max_drawdown_pct"],
            "num_trades": dual["metrics"]["num_trades"],
            "total_fees": dual["metrics"]["total_fees"],
        },
        "bollinger": {
            "total_return_pct": boll["metrics"]["total_return_pct"],
            "max_drawdown_pct": boll["metrics"]["max_drawdown_pct"],
            "num_trades": boll["metrics"]["num_trades"],
            "total_fees": boll["metrics"]["total_fees"],
        },
    }


# ---------------------------------------------------------------------------
# Figure 4: funding arbitrage dual-leg PnL, funding accrual, margin ratio
# ---------------------------------------------------------------------------


def make_fig04() -> dict:
    dataset = load_dataset("BTCUSDT_1h")
    run2 = run_sim(
        dataset,
        "funding_arb",
        {"perp_leverage": 2.0, "funding_shift": 0.0, "exit_at_end": True},
        fee_bps=10.0,
        slippage_bps=5.0,
    )
    run3 = run_sim(
        dataset,
        "funding_arb",
        {"perp_leverage": 3.0, "funding_shift": 0.0, "exit_at_end": True},
        fee_bps=10.0,
        slippage_bps=5.0,
    )

    times = [bar[0] for bar in dataset["bars"]]
    x_full = date_nums(times)
    span_days = (times[-1] - times[0]) / 86400000.0
    last = len(times) - 1

    fig = plt.figure(figsize=(7.4, 6.2))
    gs = GridSpec(
        2,
        2,
        figure=fig,
        height_ratios=[1.15, 1.0],
        hspace=0.48,
        wspace=0.26,
        left=0.075,
        right=0.985,
        top=0.81,
        bottom=0.085,
    )

    # Panel A: dual-leg PnL for 2x
    ax_a = fig.add_subplot(gs[0, :])
    ledger = run2["extras"]["ledger"]
    a_times = [row["t"] for row in ledger]
    a_x = date_nums(a_times)
    spot_pnl = np.array([row["spot_pnl"] for row in ledger], dtype=float)
    perp_pnl = np.array([row["perp_pnl"] for row in ledger], dtype=float)
    funding_cum = np.array([row["funding_cum"] for row in ledger], dtype=float)
    equity_pnl = np.array([row["equity"] for row in ledger], dtype=float) - 10000.0
    ax_a.plot(a_x, spot_pnl, color=GREEN, lw=1.5, label="现货多头累计盈亏")
    ax_a.plot(a_x, perp_pnl, color=RED, lw=1.5, label="永续空头累计盈亏")
    ax_a.plot(a_x, equity_pnl, color=INK, lw=1.9, label="组合权益盈亏（含资金费与手续费）")
    ax_a.axhline(0, color=MUTED, lw=0.75, ls=":")
    ax_a.fill_between(a_x, equity_pnl, 0, color=ACCENT_LIGHT, alpha=0.55)
    ax_a.set_ylabel("累计盈亏（USDT）")
    ax_a.set_title("A · 双腿价格盈亏相互抵消，净结果取决于资金费（2x 示例）", loc="left", pad=8)
    ax_a.legend(loc="upper left", ncol=3, handlelength=1.8, columnspacing=1.0, fontsize=7.8)
    apply_date_axis(ax_a, span_days)


    # Panel B: cumulative 8h funding for 2x vs 3x
    ax_b = fig.add_subplot(gs[1, 0])
    l3 = run3["extras"]["ledger"]
    x3 = date_nums([row["t"] for row in l3])
    fc3 = np.array([row["funding_cum"] for row in l3], dtype=float)
    ax_b.step(a_x, funding_cum, where="post", color=ACCENT, lw=1.7, label="2x 累计资金费")
    ax_b.step(x3, fc3, where="post", color=AMBER, lw=1.5, ls="--", label="3x 累计资金费")
    ax_b.fill_between(a_x, 0, funding_cum, step="post", color=ACCENT_LIGHT, alpha=0.55)
    ax_b.axhline(0, color=MUTED, lw=0.7, ls=":")
    ax_b.set_ylabel("累计资金费（USDT）")
    ax_b.set_title("B · 累计 8h 资金费结算", loc="left", pad=8)
    ax_b.legend(loc="upper left", fontsize=7.6, handlelength=1.8)
    apply_date_axis(ax_b, span_days)
    events = len(run2["extras"]["funding_series"])
    ax_b.text(
        0.97,
        0.1,
        f"{events} 次 / 每 8h 结算\n2x：{run2['extras']['total_funding']:,.2f} USDT\n3x：{run3['extras']['total_funding']:,.2f} USDT",
        transform=ax_b.transAxes,
        ha="right",
        va="bottom",
        fontsize=7.6,
        color=INK,
        bbox=dict(boxstyle="round,pad=0.3", fc="white", ec=GRID, lw=0.65, alpha=0.95),
    )

    # Panel C: margin-ratio danger zone for 2x vs 3x
    ax_c = fig.add_subplot(gs[1, 1])
    mr2 = np.array([row["margin_ratio_pct"] for row in ledger], dtype=float)
    mr3 = np.array([row["margin_ratio_pct"] for row in l3], dtype=float)
    ax_c.axhspan(-10, 10, color=RED_LIGHT, alpha=0.8, zorder=0)
    ax_c.axhline(0.5, color=RED, lw=1.0, ls="--", label="维持保证金 0.5%")
    ax_c.axhline(0, color=MUTED, lw=0.7, ls=":")
    ax_c.plot(a_x, mr2, color=ACCENT, lw=1.6, label="2x 保证金率")
    ax_c.plot(x3, mr3, color=AMBER, lw=1.55, label="3x 保证金率")
    ax_c.set_ylabel("保证金率（%）")
    ax_c.set_title("C · 2x vs 3x：保证金率危险区", loc="left", pad=8)
    ax_c.set_ylim(-12, 58)
    apply_date_axis(ax_c, span_days)
    ax_c.text(a_x[-1], mr2[-1] + 3.0, "2x", color=ACCENT, fontsize=7.6, fontweight="bold", ha="right")
    ax_c.text(x3[-1], mr3[-1] - 4.0, "3x", color=AMBER, fontsize=7.6, fontweight="bold", ha="right")
    ax_c.text(a_x[4], 2.0, "维持保证金 0.5%", color=RED, fontsize=7.1, ha="left", va="bottom")
    min2 = run2["extras"]["margin_safety"]["min_margin_ratio_pct"]
    min3 = run3["extras"]["margin_safety"]["min_margin_ratio_pct"]
    liq3 = run3["extras"]["margin_safety"]["liquidated"]
    ax_c.text(
        0.03,
        0.05,
        f"2x 最低 {min2:.2f}%（未触发）\n3x 最低 {min3:.2f}%（{'触发 margin_call' if liq3 else '未触发'}）",
        transform=ax_c.transAxes,
        ha="left",
        va="bottom",
        fontsize=7.4,
        color=INK,
        bbox=dict(boxstyle="round,pad=0.28", fc="white", ec=GRID, lw=0.65, alpha=0.95),
    )

    fig.suptitle(
        "期现资金费率套利：双腿对冲、8h 资金费累积与杠杆强平风险",
        fontsize=12.8,
        fontweight="bold",
        x=0.07,
        ha="left",
        y=0.985,
    )
    fig.text(
        0.07,
        0.929,
        "BTCUSDT 1h · 89 次资金费结算 · 初始 10,000 USDT · Taker 10 bps + 滑点 5 bps · 2x 名义 6,667 / 3x 名义 7,500 USDT",
        fontsize=7.9,
        color=INK_SOFT,
        ha="left",
    )
    fig.text(
        0.07,
        0.902,
        "价格上涨使现货腿赚钱、永续腿亏钱；杠杆越高，永续保证金率越早跌入 0.5% 强平线下方。",
        fontsize=7.9,
        color=INK_SOFT,
        ha="left",
    )
    save_pdf(fig, "fig04_funding_arb.pdf")
    return {
        "2x": {
            "total_return_pct": run2["metrics"]["total_return_pct"],
            "total_funding": run2["extras"]["total_funding"],
            "min_margin_ratio_pct": min2,
            "liquidated": run2["extras"]["margin_safety"]["liquidated"],
            "notional": run2["extras"]["notional"],
            "total_fees": run2["metrics"]["total_fees"],
        },
        "3x": {
            "total_return_pct": run3["metrics"]["total_return_pct"],
            "total_funding": run3["extras"]["total_funding"],
            "min_margin_ratio_pct": min3,
            "liquidated": run3["extras"]["margin_safety"]["liquidated"],
            "notional": run3["extras"]["notional"],
            "total_fees": run3["metrics"]["total_fees"],
        },
        "funding_events": events,
    }


# ---------------------------------------------------------------------------
# Figure 5: look-ahead bias illustration + IS/OOS overfitting proof
# ---------------------------------------------------------------------------


def make_fig05() -> dict:
    dataset = load_dataset("ETHUSDT_1h")
    params = {"window": 20, "std_mult": 2.0, "stop_loss_pct": 5.0}
    response = run_sim(dataset, "bollinger", params, fee_bps=10.0, slippage_bps=5.0)
    bars = dataset["bars"]
    times = [bar[0] for bar in bars]
    ind = response["extras"]["indicators"]

    split_ratio = 0.65
    split = compute_split_summary(response, bars, split_ratio)

    # Use a real entry with a visible T+1 gap: entry bar #261, signal bar #260.
    entry_idx = 261
    signal_idx = entry_idx - 1
    trade = next(tr for tr in response["trades"] if times.index(tr["entry_t"]) == entry_idx)
    entry_bar = bars[entry_idx]
    signal_bar = bars[signal_idx]
    signal_close = signal_bar[4]
    entry_open = entry_bar[1]
    entry_fill = trade["entry_price"]
    gap_bps = (entry_open / signal_close - 1.0) * 10000.0
    lookahead_saving_bps = (entry_fill / signal_close - 1.0) * 10000.0

    fig = plt.figure(figsize=(7.4, 6.95))
    gs = GridSpec(
        2,
        1,
        figure=fig,
        height_ratios=[1.0, 1.02],
        hspace=0.48,
        left=0.085,
        right=0.985,
        top=0.82,
        bottom=0.08,
    )

    # Panel A: look-ahead illustration
    ax_a = fig.add_subplot(gs[0])
    start = max(0, signal_idx - 8)
    end = min(len(bars), entry_idx + 7)
    window_bars = bars[start:end]
    xw = plot_candles(ax_a, window_bars)
    x_sig = xw[signal_idx - start]
    x_ent = xw[entry_idx - start]
    spacing = float(np.median(np.diff(xw)))

    for key, color in (("upper", AMBER), ("mid", ACCENT), ("lower", GREEN)):
        series = ind[key][start:end]
        xs = [xw[i] for i, point in enumerate(series) if point[1] is not None]
        ys = [float(point[1]) for point in series if point[1] is not None]
        if xs:
            ax_a.plot(xs, ys, color=color, lw=0.9 if key != "mid" else 1.0, ls="-" if key == "mid" else "--", alpha=0.75)
    ax_a.axvspan(x_sig - spacing * 0.48, x_sig + spacing * 0.48, color=ACCENT, alpha=0.10, zorder=0)
    ax_a.axvspan(x_ent - spacing * 0.48, x_ent + spacing * 0.48, color=AMBER, alpha=0.12, zorder=0)
    ax_a.axhline(signal_close, color=ACCENT, lw=0.85, ls=(0, (4, 3)), zorder=1)
    ax_a.plot([x_sig], [signal_close], marker="o", ms=5.0, color=ACCENT, mec="white", mew=0.8, zorder=6)
    ax_a.plot([x_ent], [entry_fill], marker="^", ms=6.0, color=GREEN, mec="white", mew=0.8, zorder=6)

    y_span = max(bar[2] for bar in window_bars) - min(bar[3] for bar in window_bars)
    ax_a.set_ylim(min(bar[3] for bar in window_bars) - y_span * 0.18, max(bar[2] for bar in window_bars) + y_span * 0.28)
    ax_a.set_xlim(xw[0] - spacing * 0.7, xw[-1] + spacing * 2.6)
    ax_a.set_ylabel("价格（USDT）")
    ax_a.set_title("A · 未来函数示意：T 收盘信号 vs T+1 开盘成交（虚线：上/下轨，实线：中轨）", loc="left", pad=8)
    apply_date_axis(ax_a, 16 / 24.0)

    ax_a.annotate(
        f"T 收盘 {signal_close:,.2f} < 下轨 → 买入信号",
        xy=(x_sig, signal_close),
        xytext=(x_sig - spacing * 5.9, ax_a.get_ylim()[1] - y_span * 0.2),
        fontsize=8.0,
        color=ACCENT,
        arrowprops=dict(arrowstyle="-", color=ACCENT, lw=0.8),
        bbox=dict(boxstyle="round,pad=0.28", fc="white", ec="none", alpha=0.92),
    )
    ax_a.annotate(
        f"T+1 开盘 {entry_open:,.2f}\n诚实成交 = open × (1 + 5 bps) = {entry_fill:,.2f}",
        xy=(x_ent, entry_fill),
        xytext=(x_ent + spacing * 1.15, ax_a.get_ylim()[0] + y_span * 0.16),
        fontsize=8.0,
        color=GREEN,
        arrowprops=dict(arrowstyle="-", color=GREEN, lw=0.8),
        bbox=dict(boxstyle="round,pad=0.28", fc="white", ec=GRID, lw=0.65, alpha=0.96),
    )
    ax_a.text(
        0.985,
        0.96,
        f"若偷看未来改用 T 收盘价买入：\n相对诚实成交少付约 {lookahead_saving_bps:.1f} bps\n（T+1 开盘跳空 {gap_bps:+.1f} bps + 滑点 5 bps）",
        transform=ax_a.transAxes,
        ha="right",
        va="top",
        fontsize=7.7,
        color=RED,
        bbox=dict(boxstyle="round,pad=0.32", fc="white", ec=RED_LIGHT, lw=0.8, alpha=0.96),
    )

    # Panel B: IS vs OOS split over the uninterrupted run
    ax_b = fig.add_subplot(gs[1])
    times_eq, eq = equity_array(response)
    x_eq = date_nums(times_eq)
    idx = split["split_index"]
    x_split = x_eq[idx - 1]
    x_start = x_eq[0]
    x_end = x_eq[-1]
    ax_b.axvspan(x_start, x_split, color=ACCENT_LIGHT, alpha=0.55, zorder=0)
    ax_b.axvspan(x_split, x_end, color=AMBER_LIGHT, alpha=0.65, zorder=0)
    ax_b.axvline(x_split, color=INK_SOFT, lw=1.0, ls="--", zorder=1)
    ax_b.plot(x_eq, eq, color=INK, lw=1.65, zorder=3)
    ax_b.axhline(10000, color=MUTED, lw=0.7, ls=":", zorder=0)
    ax_b.set_ylabel("权益（USDT）")
    ax_b.set_xlim(x_start, x_end)
    apply_date_axis(ax_b, (times[-1] - times[0]) / 86400000.0)
    ax_b.set_title(
        f"B · 样本内 vs 样本外：split_ratio = {split_ratio:.2f}，split_idx = {idx}（ETHUSDT 1h 布林带）",
        loc="left",
        pad=8,
    )

    # Mark fills lightly to show unchanged execution across partition.
    for fill in response["fills"]:
        ax_b.axvline(mdates.date2num(utc_naive(fill["t"])), color=MUTED, lw=0.35, alpha=0.25, zorder=0)

    ax_b.text(
        0.02,
        0.95,
        f"样本内 · bars 0–{idx - 1}（{split['in_sample']['bar_count']} 根）\n"
        f"收益 {split['in_sample']['total_return_pct']:+.2f}% · 最大回撤 {split['in_sample']['max_drawdown_pct']:.2f}%\n"
        f"交易 {split['in_sample']['num_trades']} 笔",
        transform=ax_b.transAxes,
        ha="left",
        va="top",
        fontsize=7.9,
        color=INK,
        bbox=dict(boxstyle="round,pad=0.32", fc="white", ec=ACCENT_LIGHT, lw=0.8, alpha=0.95),
    )
    verdict = "true（样本外转负）" if split["overfit_flag"] else "false"
    ax_b.text(
        0.985,
        0.95,
        f"样本外 · {split['out_of_sample']['bar_count']} 根 · 交易 {split['out_of_sample']['num_trades']} 笔\n"
        f"收益 {split['out_of_sample']['total_return_pct']:+.2f}% · 回撤 {split['out_of_sample']['max_drawdown_pct']:.2f}%\n"
        f"退化 {split['degradation_pct']:.2f} 个百分点\n"
        f"overfit_flag = {verdict}",
        transform=ax_b.transAxes,
        ha="right",
        va="top",
        fontsize=7.7,
        color=INK,
        bbox=dict(boxstyle="round,pad=0.32", fc="white", ec=AMBER_LIGHT, lw=0.8, alpha=0.95),
    )

    fig.suptitle(
        "回测的两面镜子：未来函数（执行时点）与参数过拟合（样本外）",
        fontsize=12.8,
        fontweight="bold",
        x=0.08,
        ha="left",
        y=0.985,
    )
    fig.text(
        0.08,
        0.93,
        "上：ETHUSDT 1h 布林带第 5 笔交易的真实信号与 T+1 成交；下：同一连续回测按 §4.5 切分，交易规则不变",
        fontsize=8.0,
        color=INK_SOFT,
        ha="left",
    )
    save_pdf(fig, "fig05_overfit_lookahead.pdf")
    split["lookahead_demo"] = {
        "entry_bar_index": entry_idx,
        "signal_close": signal_close,
        "entry_open": entry_open,
        "entry_fill": entry_fill,
        "gap_bps": gap_bps,
        "lookahead_saving_bps": lookahead_saving_bps,
    }
    return split


# ---------------------------------------------------------------------------
# Figure 6: 4-panel sequential trade storyboard
# ---------------------------------------------------------------------------


def make_fig06() -> dict:
    dataset = load_dataset("ETHUSDT_1h")
    params = {"window": 20, "std_mult": 2.0, "stop_loss_pct": 5.0}
    response = run_sim(dataset, "bollinger", params, fee_bps=10.0, slippage_bps=5.0)
    bars = dataset["bars"]
    times = [bar[0] for bar in bars]
    ind = response["extras"]["indicators"]
    _, equity = equity_array(response)
    trade = response["trades"][0]
    entry_idx = times.index(trade["entry_t"])
    exit_idx = times.index(trade["exit_t"])
    signal_idx = entry_idx - 1
    exit_signal_idx = exit_idx - 1
    entry_fill_rec = response["fills"][0]
    exit_fill_rec = response["fills"][1]

    # Cash evolution derived directly from fill records (10000 before, 0 held, proceeds after).
    cash = np.full(len(times), np.nan)
    cash[:entry_idx] = 10000.0
    cash[entry_idx:exit_idx] = float(entry_fill_rec.get("cash_after", 0.0))
    cash[exit_idx:] = float(exit_fill_rec.get("cash_after", 10551.65))

    win_start = max(0, signal_idx - 7)
    win_end = min(len(bars), exit_idx + 7)
    win_bars = bars[win_start:win_end]
    win_x = date_nums([bar[0] for bar in win_bars])
    x_sig = date_nums([bars[signal_idx][0]])[0]
    x_ent = date_nums([bars[entry_idx][0]])[0]
    x_exit_sig = date_nums([bars[exit_signal_idx][0]])[0]
    x_exit = date_nums([bars[exit_idx][0]])[0]
    spacing = float(np.median(np.diff(win_x)))

    prices = [bar[2] for bar in win_bars] + [bar[3] for bar in win_bars]
    y_low = min(prices) - (max(prices) - min(prices)) * 0.15
    y_high = max(prices) + (max(prices) - min(prices)) * 0.24
    eq_win = equity[win_start:win_end]
    eq_min, eq_max = float(np.min(eq_win)), float(np.max(eq_win))
    eq_pad = max(30.0, (eq_max - eq_min) * 0.35)

    fig = plt.figure(figsize=(7.4, 6.65))
    outer = GridSpec(
        2,
        2,
        figure=fig,
        hspace=0.52,
        wspace=0.2,
        left=0.075,
        right=0.985,
        top=0.81,
        bottom=0.075,
    )

    panels = [
        {
            "title": "① 信号 · T 收盘跌破下轨",
            "cutoff": signal_idx,
            "reveal_idx": signal_idx,
        },
        {
            "title": "② 执行 · T+1 开盘买入",
            "cutoff": entry_idx,
            "reveal_idx": entry_idx,
        },
        {
            "title": "③ 持仓 · 逐根盯市浮盈",
            "cutoff": exit_idx - 1,
            "reveal_idx": exit_idx - 1,
        },
        {
            "title": "④ 离场 · T+1 开盘卖出",
            "cutoff": exit_idx,
            "reveal_idx": win_end - 1,
        },
    ]

    for panel_idx, panel in enumerate(panels):
        inner = GridSpecFromSubplotSpec(
            2,
            1,
            subplot_spec=outer[panel_idx // 2, panel_idx % 2],
            height_ratios=[3.4, 1.05],
            hspace=0.08,
        )
        ax = fig.add_subplot(inner[0])
        ax_bal = fig.add_subplot(inner[1], sharex=ax)

        # Faint full-window candles remain visible for context; active history is full opacity.
        all_x = plot_candles(ax, win_bars, alpha=0.16, zorder=1)
        cutoff = panel["cutoff"]
        rel_end = min(cutoff - win_start + 1, len(win_bars))
        active_bars = win_bars[:rel_end]
        plot_candles(ax, active_bars, alpha=1.0, zorder=3)

        for key, color in (("upper", AMBER), ("mid", ACCENT), ("lower", GREEN)):
            series = ind[key][win_start : win_start + len(win_bars)]
            xs = [win_x[i] for i, point in enumerate(series) if point[1] is not None]
            ys = [float(point[1]) for point in series if point[1] is not None]
            if xs:
                ax.plot(xs, ys, color=color, lw=0.75, ls="--" if key != "mid" else "-", alpha=0.55, zorder=2)

        ax.set_xlim(win_x[0] - spacing * 0.8, win_x[-1] + spacing * 0.9)
        ax.set_ylim(y_low, y_high)
        ax.set_ylabel("价格（USDT）")
        ax.set_title(panel["title"], loc="left", pad=7, fontsize=9.8)
        ax.grid(axis="x", visible=False)
        apply_date_axis(ax, (win_bars[-1][0] - win_bars[0][0]) / 86400000.0)
        ax.tick_params(axis="x", labelbottom=False)

        # Progressive execution markers.
        if panel_idx >= 0:
            ax.axvspan(x_sig - spacing * 0.45, x_sig + spacing * 0.45, color=ACCENT, alpha=0.10, zorder=0)
            ax.plot([x_sig], [bars[signal_idx][4]], marker="o", ms=4.2, color=ACCENT, mec="white", mew=0.7, zorder=6)
        if panel_idx >= 1:
            ax.axvspan(x_ent - spacing * 0.45, x_ent + spacing * 0.45, color=GREEN, alpha=0.12, zorder=0)
            ax.plot([x_ent], [entry_fill_rec["price"]], marker="^", ms=5.8, color=GREEN, mec="white", mew=0.7, zorder=7)
        if panel_idx >= 3:
            ax.axvspan(x_exit - spacing * 0.45, x_exit + spacing * 0.45, color=RED, alpha=0.11, zorder=0)
            ax.plot([x_exit], [exit_fill_rec["price"]], marker="v", ms=5.8, color=RED, mec="white", mew=0.7, zorder=7)
        if panel_idx >= 2:
            ax.axvspan(x_ent, x_exit, color=ACCENT, alpha=0.035, zorder=0)

        # Panel-specific annotations (kept short for legibility).
        if panel_idx == 0:
            ax.annotate(
                f"close {signal_close_of(bars[signal_idx]):,.2f} < 下轨",
                xy=(x_sig, bars[signal_idx][4]),
                xytext=(win_x[0] + spacing * 0.1, y_high - (y_high - y_low) * 0.16),
                fontsize=7.5,
                color=ACCENT,
                arrowprops=dict(arrowstyle="-", color=ACCENT, lw=0.75),
                bbox=dict(boxstyle="round,pad=0.26", fc="white", ec="none", alpha=0.92),
            )
            ax.text(
                0.985,
                0.04,
                "现金 10,000 · 空仓等待 T+1 开盘",
                transform=ax.transAxes,
                ha="right",
                va="bottom",
                fontsize=7.3,
                color=INK_SOFT,
                bbox=dict(boxstyle="round,pad=0.22", fc="white", ec=GRID, lw=0.6, alpha=0.92),
            )
        elif panel_idx == 1:
            ax.annotate(
                f"买入 {entry_fill_rec['qty']:.2f} ETH @ {entry_fill_rec['price']:,.2f}\n"
                f"名义 {entry_fill_rec['notional']:,.2f} · 手续费 {entry_fill_rec['fee']:.2f}",
                xy=(x_ent, entry_fill_rec["price"]),
                xytext=(x_ent + spacing * 1.5, y_low + (y_high - y_low) * 0.72),
                fontsize=7.4,
                color=GREEN,
                arrowprops=dict(arrowstyle="-", color=GREEN, lw=0.75),
                bbox=dict(boxstyle="round,pad=0.26", fc="white", ec=GRID, lw=0.6, alpha=0.95),
            )
        elif panel_idx == 2:
            hold_close = bars[exit_idx - 1][4]
            ax.annotate(
                f"持有 {exit_idx - entry_idx} 根 K 线\n" f"收盘 {hold_close:,.2f} · 权益 {equity[exit_idx - 1]:,.0f}",
                xy=(win_x[exit_signal_idx - win_start], hold_close),
                xytext=(win_x[0] + spacing * 0.2, y_high - (y_high - y_low) * 0.17),
                fontsize=7.4,
                color=ACCENT,
                arrowprops=dict(arrowstyle="-", color=ACCENT, lw=0.75),
                bbox=dict(boxstyle="round,pad=0.26", fc="white", ec=GRID, lw=0.6, alpha=0.95),
            )
        else:
            ax.annotate(
                f"卖出 @ {exit_fill_rec['price']:,.2f}\n净盈亏 +{trade['net_pnl']:,.2f} USDT（+{trade['return_pct']:.2f}%）",
                xy=(x_exit, exit_fill_rec["price"]),
                xytext=(win_x[0] + spacing * 0.35, y_high - (y_high - y_low) * 0.1),
                fontsize=7.4,
                color=RED,
                ha="left",
                va="top",
                arrowprops=dict(arrowstyle="-", color=RED, lw=0.75),
                bbox=dict(boxstyle="round,pad=0.26", fc="white", ec=GRID, lw=0.6, alpha=0.95),
            )
            ax.annotate(
                "close > 中轨\n触发卖出信号",
                xy=(x_exit_sig, bars[exit_signal_idx][4]),
                xytext=(win_x[0] + spacing * 0.3, y_low + (y_high - y_low) * 0.08),
                fontsize=7.1,
                color=RED,
                ha="left",
                va="bottom",
                arrowprops=dict(arrowstyle="-", color=RED, lw=0.7),
                bbox=dict(boxstyle="round,pad=0.22", fc="white", ec="none", alpha=0.92),
            )

        # Balance / equity strip.
        rel_reveal = max(0, panel["reveal_idx"] - win_start)
        x_bal = win_x[: rel_reveal + 1]
        eq_bal = equity[win_start : win_start + rel_reveal + 1]
        ax_bal.plot(x_bal, eq_bal, color=INK, lw=1.35)
        ax_bal.axhline(10000, color=MUTED, lw=0.6, ls=":")
        ax_bal.set_ylim(eq_min - eq_pad, eq_max + eq_pad)
        ax_bal.set_xlim(win_x[0] - spacing * 0.8, win_x[-1] + spacing * 0.9)
        ax_bal.set_ylabel("权益", fontsize=6.8, labelpad=2)
        ax_bal.tick_params(axis="y", labelsize=6.5, length=2)
        ax_bal.tick_params(axis="x", labelsize=6.6, length=2)
        ax_bal.grid(axis="x", visible=False)
        apply_date_axis(ax_bal, (win_bars[-1][0] - win_bars[0][0]) / 86400000.0)
        if panel_idx == 0:
            cash_status = "现金 10,000 · 空仓等待"
        elif panel_idx in (1, 2):
            cash_status = f"现金 0 · 持仓 {entry_fill_rec['qty']:.2f} ETH"
        else:
            cash_status = f"现金 {exit_fill_rec.get('cash_after', 0.0):,.2f} · 已平仓"
        ax_bal.text(
            0.985,
            0.12,
            cash_status,
            transform=ax_bal.transAxes,
            ha="right",
            va="bottom",
            fontsize=6.4,
            color=ACCENT,
            bbox=dict(boxstyle="round,pad=0.18", fc="white", ec="none", alpha=0.82),
        )
        if panel_idx < 2:
            ax_bal.tick_params(axis="x", labelbottom=False)

    fig.suptitle(
        "单笔交易回放分镜：ETHUSDT 1h 布林带首笔交易（K 线、执行与余额演变）",
        fontsize=12.6,
        fontweight="bold",
        x=0.07,
        ha="left",
        y=0.985,
    )
    fig.text(
        0.07,
        0.926,
        "初始 10,000 USDT · Taker 10 bps + 滑点 5 bps · 信号 T 收盘生成 → T+1 开盘成交 · 净盈亏 +551.65 USDT（+5.52%）",
        fontsize=7.9,
        color=INK_SOFT,
        ha="left",
    )
    save_pdf(fig, "fig06_trade_storyboard.pdf")
    return {
        "entry_index": entry_idx,
        "exit_index": exit_idx,
        "entry_price": entry_fill_rec["price"],
        "exit_price": exit_fill_rec["price"],
        "qty": entry_fill_rec["qty"],
        "net_pnl": trade["net_pnl"],
        "return_pct": trade["return_pct"],
        "fees": trade["fees"],
    }


def signal_close_of(bar: list[float]) -> float:
    return float(bar[4])


# ---------------------------------------------------------------------------
# Companion GIFs (Pillow)
# ---------------------------------------------------------------------------


def _rgba_frame(fig: plt.Figure, dpi: int) -> Image.Image:
    fig.canvas.draw()
    rgba = np.asarray(fig.canvas.buffer_rgba())
    return Image.fromarray(rgba[:, :, :3], mode="RGB")


def _save_gif(frames: list[Image.Image], path: Path, duration: int = 130) -> None:
    quantized = [
        frame.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        for frame in frames
    ]
    quantized[0].save(
        path,
        save_all=True,
        append_images=quantized[1:],
        duration=duration,
        loop=0,
        optimize=True,
        disposal=2,
    )
    if path.stat().st_size >= 2 * 1024 * 1024:
        # Fallback: fewer colors then fewer frames if needed.
        quantized = [
            frame.quantize(colors=48, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
            for frame in frames
        ]
        quantized[0].save(
            path,
            save_all=True,
            append_images=quantized[1:],
            duration=duration,
            loop=0,
            optimize=True,
            disposal=2,
        )
    if path.stat().st_size >= 2 * 1024 * 1024:
        raise RuntimeError(f"GIF exceeds 2 MB limit: {path} ({path.stat().st_size} bytes)")


def make_anim_trade_replay() -> dict:
    dataset = load_dataset("ETHUSDT_1h")
    params = {"window": 20, "std_mult": 2.0, "stop_loss_pct": 5.0}
    response = run_sim(dataset, "bollinger", params, fee_bps=10.0, slippage_bps=5.0)
    bars = dataset["bars"]
    times = [bar[0] for bar in bars]
    x_all = date_nums(times)
    _, equity = equity_array(response)
    fees_by_bar = fill_fee_by_bar(response, times)
    cum_fees = np.cumsum(fees_by_bar)
    ind = response["extras"]["indicators"]
    indicators = {k: [point[1] for point in ind[k]] for k in ("mid", "upper", "lower")}

    segment_start = 20
    segment_end = 92
    viewport = 50
    n_frames = 36
    seg_lows = [b[3] for b in bars[segment_start : segment_end + 1]]
    seg_highs = [b[2] for b in bars[segment_start : segment_end + 1]]
    y_lo = min(seg_lows) * 0.992
    y_hi = max(seg_highs) * 1.012
    eq_seg = equity[segment_start : segment_end + 1]
    eq_lo = min(float(np.min(eq_seg)), 10000.0) - 55.0
    eq_hi = max(float(np.max(eq_seg)), 10000.0) + 65.0
    spacing_gif = float(np.median(np.diff(x_all)))

    fig = plt.figure(figsize=(6.4, 3.8), dpi=100)
    gs = GridSpec(
        2,
        1,
        figure=fig,
        height_ratios=[2.5, 1.0],
        hspace=0.20,
        left=0.105,
        right=0.985,
        top=0.79,
        bottom=0.175,
    )
    ax = fig.add_subplot(gs[0])
    ax_eq = fig.add_subplot(gs[1], sharex=ax)

    title_text = fig.text(0.105, 0.972, "交易回放剧场 · 布林带 · ETHUSDT 1h", fontsize=10.0, fontweight="bold", color=INK)
    hud_text = fig.text(0.985, 0.932, "", fontsize=7.8, color=INK, ha="right", va="top")
    narrator_text = fig.text(0.105, 0.012, "", fontsize=7.7, color=ACCENT, ha="left", va="bottom")

    frames: list[Image.Image] = []
    fill_by_idx = {times.index(f["t"]): f for f in response["fills"]}
    for k in range(n_frames):
        cur = segment_start + round(k * (segment_end - segment_start) / (n_frames - 1))
        cur = min(cur, segment_end)
        lo = max(segment_start, cur - viewport + 1)
        ax.clear()
        ax_eq.clear()

        vis = bars[lo : cur + 1]
        if vis:
            x_vis = plot_candles(ax, vis)
        else:
            x_vis = x_all[lo : cur + 1]
        for key, color in (("upper", AMBER), ("mid", ACCENT), ("lower", GREEN)):
            vals = indicators[key]
            xs = [x_all[i] for i in range(lo, cur + 1) if i < len(vals) and vals[i] is not None]
            ys = [float(vals[i]) for i in range(lo, cur + 1) if i < len(vals) and vals[i] is not None]
            if xs:
                ax.plot(xs, ys, color=color, lw=0.8, ls="--" if key != "mid" else "-", alpha=0.7)
        for idx, fill in fill_by_idx.items():
            if idx <= cur and lo <= idx <= cur:
                color = GREEN if fill["side"] == "buy" else RED
                marker = "^" if fill["side"] == "buy" else "v"
                ax.plot([x_all[idx]], [fill["price"]], marker=marker, ms=6, color=color, mec="white", mew=0.8, zorder=7)
                if fill["side"] == "buy":
                    offset = (6, 12)
                    ha, va = "left", "bottom"
                else:
                    offset = (-6, 12)
                    ha, va = "right", "bottom"
                ax.annotate(
                    f"{'买入' if fill['side'] == 'buy' else '卖出'} @ {fill['price']:,.2f}",
                    xy=(x_all[idx], fill["price"]),
                    xytext=offset,
                    textcoords="offset points",
                    fontsize=7.1,
                    ha=ha,
                    va=va,
                    color=color,
                    zorder=12,
                    bbox=dict(boxstyle="round,pad=0.2", fc="white", ec="none", alpha=0.94),
                )
        ax.set_xlim(x_all[lo] - spacing_gif * 0.7, x_all[cur] + spacing_gif * 0.9)
        ax.set_ylim(y_lo, y_hi)
        ax.set_ylabel("价格（USDT）", fontsize=8)
        ax.tick_params(labelsize=7.2)
        ax.set_title(f"K 线与布林带 · bar {cur + 1}/{len(bars)}", loc="left", fontsize=8.6, pad=5)
        ax.tick_params(axis="x", labelbottom=False)

        ax_eq.plot(x_all[: cur + 1], equity[: cur + 1], color=INK, lw=1.35)
        ax_eq.axhline(10000, color=MUTED, lw=0.6, ls=":")
        ax_eq.set_xlim(x_all[lo] - spacing_gif * 0.7, x_all[cur] + spacing_gif * 0.9)
        ax_eq.set_ylim(eq_lo, eq_hi)
        ax_eq.set_ylabel("权益", fontsize=8)
        ax_eq.tick_params(labelsize=7.2)
        ax_eq.set_title("权益曲线（逐根收盘盯市）", loc="left", fontsize=8.2, pad=4)
        ax_eq.xaxis.set_major_locator(mdates.HourLocator(byhour=[0, 12]))
        ax_eq.xaxis.set_major_formatter(mdates.DateFormatter("%m-%d %H:%M"))
        ax_eq.grid(axis="x", visible=False)
        ax.grid(axis="x", visible=False)

        cur_time = times[cur]
        hud_text.set_text(
            f"第 {cur + 1}/{len(bars)} 根 · 净值 {equity[cur]:,.0f} USDT · 累计费用 {cum_fees[cur]:,.2f} USDT"
        )
        if cur in fill_by_idx:
            fill = fill_by_idx[cur]
            side_cn = "买入" if fill["side"] == "buy" else "卖出"
            narrator_text.set_text(
                f"T+1 开盘{side_cn}：{fill['qty']:.2f} ETH @ {fill['price']:,.2f}，手续费 {fill['fee']:.2f} USDT（含 5 bps 滑点）"
            )
            narrator_text.set_color(GREEN if fill["side"] == "buy" else RED)
        elif cur + 1 in fill_by_idx:
            narrator_text.set_text("T 收盘触发信号：条件满足，订单将在下一根 K 线开盘执行（防未来函数）")
            narrator_text.set_color(ACCENT)
        else:
            narrator_text.set_text(
                f"{utc_naive(cur_time).strftime('%Y-%m-%d %H:%M')} UTC · 收盘 {bars[cur][4]:,.2f} · 观察价格与布林带演化"
            )
            narrator_text.set_color(INK_SOFT)

        fig.canvas.draw()
        assert_no_missing_glyphs(fig)
        frames.append(_rgba_frame(fig, 100))
    plt.close(fig)

    out = ASSETS / "anim_trade_replay.gif"
    _save_gif(frames, out, duration=140)
    return {
        "path": str(out.relative_to(REPO_ROOT)),
        "frames": len(frames),
        "bytes": out.stat().st_size,
    }


def make_anim_fee_drag() -> dict:
    dataset = load_dataset("BTCUSDT_1h")
    params = {"fast": 2, "slow": 5, "cooldown_bars": 0}
    gross = run_sim(dataset, "dual_ma", params, fee_bps=0.0, slippage_bps=0.0)
    net = run_sim(dataset, "dual_ma", params, fee_bps=10.0, slippage_bps=5.0)
    times = [bar[0] for bar in dataset["bars"]]
    x = date_nums(times)
    _, gross_eq = equity_array(gross)
    _, net_eq = equity_array(net)
    fees_by_bar = fill_fee_by_bar(net, times)
    cum_fees = np.cumsum(fees_by_bar)

    n = len(times)
    n_frames = 40
    y_lo = min(float(np.min(gross_eq)), float(np.min(net_eq)), 10000.0) - 120.0
    y_hi = max(float(np.max(gross_eq)), float(np.max(net_eq))) * 1.035
    fee_hi = max(float(cum_fees[-1]) * 1.12, 1.0)

    fig = plt.figure(figsize=(6.4, 3.8), dpi=100)
    gs = GridSpec(
        2,
        1,
        figure=fig,
        height_ratios=[2.55, 0.95],
        hspace=0.18,
        left=0.11,
        right=0.985,
        top=0.79,
        bottom=0.17,
    )
    ax = fig.add_subplot(gs[0])
    ax_fee = fig.add_subplot(gs[1], sharex=ax)
    fig.text(0.11, 0.972, "费用拖累：毛收益 vs 净收益 · 双均线 fast=2 / slow=5 · BTCUSDT 1h", fontsize=9.5, fontweight="bold", color=INK)
    hud_text = fig.text(0.985, 0.932, "", fontsize=7.8, color=INK, ha="right", va="top")
    note_text = fig.text(0.11, 0.012, "毛收益：0 费率 / 0 滑点；净收益：Taker 10 bps + 滑点 5 bps；红色区域 = 摩擦成本吞噬的权益", fontsize=7.2, color=INK_SOFT, ha="left", va="bottom")

    frames: list[Image.Image] = []
    for k in range(n_frames):
        cur = min(n - 1, round(k * (n - 1) / (n_frames - 1)))
        ax.clear()
        ax_fee.clear()
        ax.plot(x[: cur + 1], gross_eq[: cur + 1], color=SLATE, lw=1.45, ls="--", label="毛收益")
        ax.plot(x[: cur + 1], net_eq[: cur + 1], color=ACCENT, lw=1.6, label="净收益")
        ax.fill_between(x[: cur + 1], net_eq[: cur + 1], gross_eq[: cur + 1], color=RED_LIGHT, alpha=0.85, linewidth=0)
        ax.axhline(10000, color=MUTED, lw=0.65, ls=":")
        ax.set_xlim(x[0], x[-1])
        ax.set_ylim(y_lo, y_hi)
        ax.set_ylabel("权益（USDT）", fontsize=8)
        ax.tick_params(labelsize=7.2)
        ax.legend(loc="upper left", fontsize=7.4, handlelength=1.6)
        ax.tick_params(axis="x", labelbottom=False)
        ax.grid(axis="x", visible=False)
        ax.set_title(f"权益曲线 · bar {cur + 1}/{n}", loc="left", fontsize=8.6, pad=5)

        ax_fee.fill_between(x[: cur + 1], 0, cum_fees[: cur + 1], color=RED_LIGHT, alpha=0.9)
        ax_fee.plot(x[: cur + 1], cum_fees[: cur + 1], color=RED, lw=1.3)
        ax_fee.set_xlim(x[0], x[-1])
        ax_fee.set_ylim(0, fee_hi)
        ax_fee.set_ylabel("累计费用", fontsize=7.6)
        ax_fee.tick_params(labelsize=7.0)
        ax_fee.set_title("累计手续费 + 滑点成本（USDT）", loc="left", fontsize=8.1, pad=4)
        ax_fee.grid(axis="x", visible=False)
        ax_fee.xaxis.set_major_locator(mdates.DayLocator(interval=5))
        ax_fee.xaxis.set_major_formatter(mdates.DateFormatter("%m-%d"))

        gross_ret = (gross_eq[cur] / 10000.0 - 1.0) * 100.0
        net_ret = (net_eq[cur] / 10000.0 - 1.0) * 100.0
        hud_text.set_text(
            f"毛 {gross_ret:+.2f}% → 净 {net_ret:+.2f}% · 费用 {cum_fees[cur]:,.0f} USDT"
        )
        fig.canvas.draw()
        assert_no_missing_glyphs(fig)
        frames.append(_rgba_frame(fig, 100))
    plt.close(fig)

    out = ASSETS / "anim_fee_drag.gif"
    _save_gif(frames, out, duration=120)
    return {
        "path": str(out.relative_to(REPO_ROOT)),
        "frames": len(frames),
        "bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def main() -> int:
    ASSETS.mkdir(parents=True, exist_ok=True)
    font_name, font_path = configure_fonts()
    print(f"[fonts] {font_name} -> {font_path}")

    stats = {}
    stats["fig01"] = {"files": [str((ASSETS / "fig01_kline_orderbook.pdf").relative_to(REPO_ROOT))]}
    make_fig01()
    stats["fig02"] = make_fig02()
    stats["fig03"] = make_fig03()
    stats["fig04"] = make_fig04()
    stats["fig05"] = make_fig05()
    stats["fig06"] = make_fig06()
    stats["anim_trade_replay"] = make_anim_trade_replay()
    stats["anim_fee_drag"] = make_anim_fee_drag()

    for filename in sorted(p.name for p in ASSETS.glob("*")):
        path = ASSETS / filename
        print(f"[output] {path.relative_to(REPO_ROOT)}  {path.stat().st_size:,} bytes")

    print("[summary]")
    print(json.dumps(stats, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
