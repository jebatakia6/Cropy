"""
Session analytics for the Live Soil Test feature.

Ported from the 'jeba' project (analytics_service.py) and rewritten to work on
plain Python lists so it has no ORM dependency.

Method (honest description):
  1. Remove outlier spikes with the Interquartile-Range (IQR) rule.
  2. Blend mean (60 %) and median (40 %) of the remaining samples.
This is simple statistics, not machine learning.
"""

from typing import List


def filter_outliers_iqr(values: List[float], factor: float = 1.5) -> List[float]:
    """Drop extreme spikes using the IQR method. <4 samples -> returned unchanged."""
    if len(values) < 4:
        return list(values)

    sorted_vals = sorted(values)
    n = len(sorted_vals)

    def percentile(p: float) -> float:
        idx = p * (n - 1)
        lower = int(idx)
        upper = min(lower + 1, n - 1)
        weight = idx - lower
        return sorted_vals[lower] * (1.0 - weight) + sorted_vals[upper] * weight

    q1 = percentile(0.25)
    q3 = percentile(0.75)
    iqr = q3 - q1
    if iqr == 0:
        return list(values)

    lo = q1 - factor * iqr
    hi = q3 + factor * iqr
    filtered = [v for v in sorted_vals if lo <= v <= hi]
    return filtered if filtered else list(values)


def compute_median(values: List[float]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    n = len(s)
    mid = n // 2
    if n % 2 == 1:
        return s[mid]
    return (s[mid - 1] + s[mid]) / 2.0


def compute_balanced_reading(values: List[float]) -> float:
    """IQR filter, then 0.6*mean + 0.4*median -> one stable number."""
    if not values:
        return 0.0
    clean = filter_outliers_iqr(values)
    mean_val = sum(clean) / len(clean)
    median_val = compute_median(clean)
    return round(mean_val * 0.6 + median_val * 0.4, 2)


def get_ph_interpretation(ph: float) -> str:
    """Plain-language pH class (general agronomy, tuned to Bangladesh soils)."""
    if ph < 5.0:
        return "Strongly Acidic (liming with dolomite usually required)"
    if ph < 6.0:
        return "Moderately Acidic (suits potato & tea; lime helps cereals)"
    if ph <= 7.3:
        return "Optimal Neutral (suitable for most Bangladeshi crops incl. Boro/Aman rice)"
    if ph <= 8.2:
        return "Mildly Alkaline (gypsum & green manure recommended)"
    return "Strongly Alkaline (salinity/sodicity stress mitigation needed)"


def analyse_samples(moisture: List[float], ph: List[float], temp: List[float]) -> dict:
    """Return balanced values + how many samples were discarded as outliers."""
    total = len(moisture)
    if total == 0:
        return {
            "total_samples": 0,
            "outliers_filtered": 0,
            "balanced_moisture": None,
            "balanced_ph": None,
            "balanced_temperature": None,
            "ph_interpretation": None,
        }

    bal_m = compute_balanced_reading(moisture)
    bal_p = compute_balanced_reading(ph)
    bal_t = compute_balanced_reading(temp)

    # outliers counted on all three channels (union by max) so the number is honest
    out_m = total - len(filter_outliers_iqr(moisture))
    out_p = total - len(filter_outliers_iqr(ph))
    out_t = total - len(filter_outliers_iqr(temp))

    return {
        "total_samples": total,
        "outliers_filtered": max(out_m, out_p, out_t),
        "balanced_moisture": bal_m,
        "balanced_ph": bal_p,
        "balanced_temperature": bal_t,
        "ph_interpretation": get_ph_interpretation(bal_p),
    }
