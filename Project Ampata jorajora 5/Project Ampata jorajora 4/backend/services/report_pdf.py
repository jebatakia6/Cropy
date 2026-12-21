"""
A4 PDF diagnostic report for one Live Soil Test session.

Uses headless Microsoft Edge / Chromium to render HTML to PDF with full
OpenType/HarfBuzz Bengali complex text shaping (conjuncts, ligatures, matras).
Falls back to ReportLab if no Chromium browser is found.
"""

import base64
import json
import os
import shutil
import subprocess
import tempfile
from datetime import datetime
from typing import Any, Dict, Optional
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from services.analytics import get_ph_interpretation

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPORTS_DIR = os.path.join(BASE_DIR, "reports")
os.makedirs(REPORTS_DIR, exist_ok=True)

PRIMARY = colors.HexColor("#059669")
DARK = colors.HexColor("#065f46")
LIGHT = colors.HexColor("#ecfdf5")
BORDER = colors.HexColor("#a7f3d0")
TEXT = colors.HexColor("#1e293b")
MUTED = colors.HexColor("#64748b")
BG = colors.HexColor("#f8fafc")

FONT_NAME_BN = "Kalpurush"
FONT_PATH_BN = os.path.join(BASE_DIR, "fonts", "kalpurush.ttf")
if not os.path.exists(FONT_PATH_BN):
    FONT_PATH_BN = r"C:\Windows\Fonts\kalpurush.ttf"

_registered_fonts = set()
def _ensure_bengali_font():
    if FONT_NAME_BN not in _registered_fonts:
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.ttfonts import TTFont
        if os.path.exists(FONT_PATH_BN):
            try:
                pdfmetrics.registerFont(TTFont(FONT_NAME_BN, FONT_PATH_BN))
                _registered_fonts.add(FONT_NAME_BN)
            except Exception as ex:
                print(f"[PDF] Font registration failed: {ex}")

_KALPURUSH_B64 = None
def _get_kalpurush_b64() -> str:
    global _KALPURUSH_B64
    if _KALPURUSH_B64 is None:
        if os.path.exists(FONT_PATH_BN):
            try:
                with open(FONT_PATH_BN, "rb") as f:
                    _KALPURUSH_B64 = base64.b64encode(f.read()).decode("ascii")
            except Exception:
                _KALPURUSH_B64 = ""
        else:
            _KALPURUSH_B64 = ""
    return _KALPURUSH_B64

CROP_NAMES_BN = {
    "Rice (Boro)": "বোরো ধান (Boro Rice)",
    "Rice (Aman)": "আমন ধান (Aman Rice)",
    "Wheat": "গম (Wheat)",
    "Potato": "গোল আলু (Potato)",
    "Brinjal": "বেগুন (Brinjal)",
    "Tomato": "টমেটো (Tomato)",
    "Maize": "ভুট্টা (Maize)",
    "Mustard": "সরিষা (Mustard)",
    "Jute": "পাট (Jute)",
    "Lentil (Mosur)": "মসুর ডাল (Lentil)",
    "Cotton": "তুলা (Cotton)",
    "Sugarcane": "আখ (Sugarcane)",
}

def _p(text: Any) -> str:
    return escape(str(text)) if text is not None else "-"

def _find_browser() -> Optional[str]:
    candidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
    for b in ("msedge", "chrome", "google-chrome", "chromium"):
        p = shutil.which(b)
        if p and os.path.isfile(p):
            return p
    return None

def _build_html_report(
    session: Dict[str, Any],
    advice: Optional[Dict[str, Any]],
    weather: Optional[Dict[str, Any]],
    district: str = "Dhaka",
    lang: str = "en",
) -> str:
    is_bn = (lang == "bn")
    sid = session["id"]
    now = datetime.now()

    font_b64 = _get_kalpurush_b64()
    font_face = ""
    if font_b64:
        font_face = f"""
        @font-face {{
          font-family: 'Kalpurush';
          src: url('data:font/truetype;charset=utf-8;base64,{font_b64}') format('truetype');
          font-weight: normal;
          font-style: normal;
        }}
        """

    title_txt = "স্মার্ট সয়েল ড্যাশবোর্ড - লাইভ মাটি পরীক্ষা রিপোর্ট" if is_bn else "Smart Soil Analysis - Live Soil Test Report"
    sub_txt = "আইওটি ভিত্তিক মাটি পরীক্ষা, আবহাওয়া পরিস্থিতি এবং এআই সার-সেচ পরামর্শ" if is_bn else "IoT-based soil testing, weather context and advisory"
    rep_id_lbl = "রিপোর্ট আইডি:" if is_bn else "REPORT ID:"
    gen_lbl = "তৈরির তারিখ:" if is_bn else "GENERATED:"

    # Metadata
    mode = session.get("mode") or "simulated"
    if is_bn:
        mode_txt = ("হার্ডওয়্যার প্রোব (সিরিয়াল/ওয়াই-ফাই)" if mode == "hardware"
                    else "ম্যানুয়াল ক্যালিব্রেটেড এন্ট্রি" if mode == "manual_entry"
                    else "সিমুলেটেড নমুনা ডেটা (প্রোব সংযুক্ত ছিল না)")
    else:
        mode_txt = ("Hardware probe (serial/Bluetooth)" if mode == "hardware"
                    else "Manual calibrated entry" if mode == "manual_entry"
                    else "SIMULATED data - no physical probe was connected")

    start, end = session.get("start_time"), session.get("end_time")
    start_txt = start or "-"
    try:
        start_txt = datetime.fromisoformat(start).strftime("%Y-%m-%d %H:%M:%S UTC")
    except Exception:
        pass
    duration = "-"
    try:
        if start and end:
            secs = int((datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds())
            duration = f"{secs // 60} মিনিট {secs % 60} সেকেন্ড" if is_bn else f"{secs // 60} min {secs % 60} sec"
    except Exception:
        pass

    # Balanced Soil Values
    bm, bp, bt = session.get("balanced_moisture"), session.get("balanced_ph"), session.get("balanced_temperature")
    if is_bn:
        m_interp = "বেশিরভাগ ফসলের চাষের জন্য সন্তোষজনক আর্দ্রতা।" if (bm is not None and bm >= 55) else "মাটিতে আর্দ্রতা কম; সম্পূরক সেচ প্রয়োজন।"
        if bp is not None:
            if 6.0 <= bp <= 7.3:
                p_interp = "চমৎকার নিরপেক্ষ pH (পুষ্টি গ্রহণের জন্য আদর্শ স্তর)।"
            elif bp < 5.5:
                p_interp = "তীব্র অম্লীয় মাটি (চুন বা ডলোমাইট প্রয়োগ সুপারিশকৃত)।"
            elif bp < 6.0:
                p_interp = "সামান্য অম্লীয় মাটি (অধিকাংশ ফসলের জন্য সহনশীল)।"
            else:
                p_interp = "ক্ষারীয় মাটি (জিপসাম ও জৈব সার প্রয়োগের পরামর্শ)।"
        else:
            p_interp = "-"
        t_interp = f"{session.get('outliers_filtered', 0)}টি আউটলায়ার নমুনা স্বয়ংক্রিয়ভাবে বর্জন করা হয়েছে।"
    else:
        m_interp = "Adequate for most crops." if (bm is not None and bm >= 55) else "Low moisture; supplemental irrigation may be needed."
        p_interp = get_ph_interpretation(bp)
        t_interp = f"{session.get('outliers_filtered', 0)} outlier sample(s) discarded."

    # Weather
    weather_html = ""
    if weather:
        rp = float(weather.get("rainfall_probability") or 0)
        if is_bn:
            w_advice = ("<span style='color: #b91c1c; font-weight: 600;'>বৃষ্টির প্রবল সম্ভাবনা রয়েছে</span> — সেচ পাম্প চালানো সাময়িক স্থগিত রাখুন।" if rp > 40
                        else "<span style='color: #047857; font-weight: 600;'>বৃষ্টির সম্ভাবনা কম</span>; স্বাভাবিক সেচ চক্র অনুসরণ করুন।")
            weather_html = f"""
            <div class="weather-box">
              <div style="margin-bottom: 4px;">
                <b>{_p(weather.get('city'))}:</b> তাপমাত্রা {_p(weather.get('temperature'))}&deg;C, 
                আর্দ্রতা {_p(weather.get('humidity'))}%, আবহাওয়ার অবস্থা: <i>{_p(weather.get('condition'))}</i>।
                <b>আগামী ২৪ ঘণ্টায় বৃষ্টির সর্বোচ্চ সম্ভাবনা:</b> {rp}%।
              </div>
              <div style="margin-top: 4px;">{w_advice}</div>
              <div style="font-size: 8px; color: #64748b; margin-top: 4px;">উৎস: {_p(weather.get('source_label'))}</div>
            </div>
            """
        else:
            w_advice = ("<span style='color: #b91c1c; font-weight: 600;'>High chance of rain</span> - consider delaying pumping." if rp > 40
                        else "<span style='color: #047857; font-weight: 600;'>Low rain probability</span>; follow the normal irrigation schedule.")
            weather_html = f"""
            <div class="weather-box">
              <div style="margin-bottom: 4px;">
                <b>{_p(weather.get('city'))}:</b> {_p(weather.get('temperature'))}&deg;C, 
                {_p(weather.get('humidity'))}% humidity, condition: <i>{_p(weather.get('condition'))}</i>.
                <b>Max rain probability (next 24 h):</b> {rp}%.
              </div>
              <div style="margin-top: 4px;">{w_advice}</div>
              <div style="font-size: 8px; color: #64748b; margin-top: 4px;">Source: {_p(weather.get('source_label'))}</div>
            </div>
            """
    else:
        no_w = "রিপোর্ট তৈরির সময় আবহাওয়ার তথ্য উপলব্ধ ছিল না।" if is_bn else "Weather data was not available when this report was generated."
        weather_html = f'<div class="weather-box" style="color: #64748b;">{no_w}</div>'

    # Advisory
    advisory_html = ""
    if advice:
        fp = advice.get("fertilizer_plan") or {}
        fp_bn = advice.get("fertilizer_plan_bn") or {}
        ip = advice.get("irrigation_plan") or {}
        ip_bn = advice.get("irrigation_plan_bn") or {}
        fit = advice.get("fit_score")

        crop_raw = advice.get("recommended_crop", "")
        crop_name = (advice.get("recommended_crop_bn") or CROP_NAMES_BN.get(crop_raw, crop_raw)) if is_bn else crop_raw
        fit_badge = f"<span class='fit-badge'>{'ফিট স্কোর' if is_bn else 'Fit Score'}: {fit}%</span>" if fit is not None else ""

        method_lbl = (advice.get("method_label_bn") or ("গুগল জেমিনাই এআই" if advice.get("method") == "gemini" else "ডেটাসেট পরিসংখ্যান ও এআই বিশ্লেষণ")) if is_bn else advice.get("method_label", "-")
        urea_val = (fp_bn.get("urea") or fp.get("urea")) if is_bn else fp.get("urea", "-")
        tsp_val = (fp_bn.get("tsp") or fp.get("tsp")) if is_bn else fp.get("tsp", "-")
        mop_val = (fp_bn.get("mop") or fp.get("mop")) if is_bn else fp.get("mop", "-")
        comp_val = (fp_bn.get("organic_compost") or fp.get("organic_compost")) if is_bn else fp.get("organic_compost", "-")
        irrig_st = (ip_bn.get("status") or ip.get("status")) if is_bn else ip.get("status", "-")
        irrig_adv = (ip_bn.get("advice") or ip.get("advice")) if is_bn else ip.get("advice", "-")

        warn_list = (advice.get("risk_warnings_bn") or advice.get("risk_warnings") or []) if is_bn else (advice.get("risk_warnings") or [])
        warn_html = ""
        for w in warn_list:
            warn_html += f"<div class='warning-box'><b>{'সতর্কতা নোট:' if is_bn else 'Risk Note:'}</b> {_p(w)}</div>"

        advisory_html = f"""
        <div class="advisory-box">
          <div class="crop-header">
            <div>
              <span style="font-size: 11px; color: #047857; font-weight: 600;">{'প্রস্তাবিত ফসল' if is_bn else 'RECOMMENDED CROP'}:</span>
              <div class="crop-name">{_p(crop_name)}</div>
            </div>
            <div>{fit_badge}</div>
          </div>
          
          <div style="font-size: 9.5px; color: #475569; margin-bottom: 8px;">
            <b>{'বিশ্লেষণ পদ্ধতি:' if is_bn else 'Analysis Method:'}</b> {_p(method_lbl)}
          </div>

          <div style="font-weight: 600; font-size: 10px; color: #065f46; margin-bottom: 4px;">{'সার প্রয়োগ নির্দেশিকা (প্রতি বিঘা / ৩৩ শতক):' if is_bn else 'Fertiliser Schedule (per bigha / 33 decimals):'}</div>
          <div class="grid-4" style="margin-bottom: 8px;">
            <div class="fert-card">
              <div class="fert-lbl">{'ইউরিয়া (N)' if is_bn else 'Urea (N)'}</div>
              <div class="fert-val">{_p(urea_val)}</div>
            </div>
            <div class="fert-card">
              <div class="fert-lbl">{'টিএসপি (P)' if is_bn else 'TSP (P)'}</div>
              <div class="fert-val">{_p(tsp_val)}</div>
            </div>
            <div class="fert-card">
              <div class="fert-lbl">{'এমওপি (K)' if is_bn else 'MoP (K)'}</div>
              <div class="fert-val">{_p(mop_val)}</div>
            </div>
            <div class="fert-card">
              <div class="fert-lbl">{'জৈব সার' if is_bn else 'Organic Compost'}</div>
              <div class="fert-val">{_p(comp_val)}</div>
            </div>
          </div>

          <div class="irrig-box">
            <div style="font-weight: 700; color: #0369a1; margin-bottom: 2px;">{'সেচ পরিকল্পনা:' if is_bn else 'Irrigation Plan:'} {_p(irrig_st)}</div>
            <div style="color: #334155;">{_p(irrig_adv)}</div>
          </div>

          {warn_html}
        </div>
        """
    else:
        no_adv = ("এই সেশনের জন্য এখনও কোনো পরামর্শ তৈরি করা হয়নি। অ্যাপে 'পরামর্শ তৈরি করুন' বোতামে চাপ দিন এবং পুনরায় রিপোর্ট ডাউনলোড করুন।"
                  if is_bn else
                  "No advisory has been generated for this session yet. Press \"Generate Advisory\" in the app, then download the report again.")
        advisory_html = f'<div class="advisory-box" style="color: #64748b;">{no_adv}</div>'

    disclaimer_text = (
        "<b>সতর্কবার্তা:</b> এই প্রতিবেদনটি উপরিউক্ত পরিমাপকৃত তথ্যের ভিত্তিতে স্বয়ংক্রিয়ভাবে তৈরি করা হয়েছে। "
        "উল্লেখিত সারের মাত্রা প্রতি বিঘা (৩৩ শতক) জমির জন্য প্রাক্কলিত এবং স্থানীয় জাত ও ভূমির ধরনের উপর নির্ভর করে কম-বেশি হতে পারে। "
        "মাঠে সার প্রয়োগের পূর্বে আপনার স্থানীয় উপসহকারী কৃষি কর্মকর্তা (SAAO)-এর সাথে পরামর্শ করুন।"
        if is_bn else
        "<b>NOTE:</b> This report was generated automatically from the readings above. "
        "Values marked as simulated were not measured in a real field. Fertiliser doses are indicative figures "
        "per bigha (33 decimals), not a certified soil-lab prescription. Consult your local Upazila Agriculture "
        "Officer before applying any input."
    )

    district_str = _p(district) + (", বাংলাদেশ" if is_bn else ", Bangladesh")

    return f"""<!DOCTYPE html>
<html lang="{'bn' if is_bn else 'en'}">
<head>
<meta charset="utf-8">
<title>{_p(title_txt)}</title>
<style>
  {font_face}
  @page {{
    size: A4 portrait;
    margin: 12mm 14mm 12mm 14mm;
  }}
  * {{
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  body {{
    font-family: 'Kalpurush', 'Hind Siliguri', 'Nirmala UI', 'Segoe UI', Arial, sans-serif;
    color: #1e293b;
    font-size: 11px;
    line-height: 1.4;
    margin: 0;
    padding: 0;
    background: #ffffff;
  }}
  .header-container {{
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2.5px solid #059669;
    padding-bottom: 6px;
    margin-bottom: 10px;
  }}
  .brand-title {{
    font-size: 17px;
    font-weight: 700;
    color: #065f46;
    margin: 0 0 2px 0;
  }}
  .subtitle {{
    font-size: 9.5px;
    color: #059669;
    font-weight: 500;
  }}
  .header-meta {{
    text-align: right;
    font-size: 9px;
    color: #475569;
    line-height: 1.35;
  }}
  .section-title {{
    font-size: 10.5px;
    font-weight: 700;
    color: #065f46;
    margin: 8px 0 4px 0;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }}
  table.meta-table, table.data-table {{
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
  }}
  table.meta-table td {{
    padding: 4px 7px;
    font-size: 9.5px;
    border: 1px solid #e2e8f0;
    background: #f8fafc;
  }}
  table.meta-table td.lbl {{
    font-weight: 600;
    color: #64748b;
    width: 14%;
    background: #f1f5f9;
  }}
  table.meta-table td.val {{
    color: #1e293b;
    width: 36%;
  }}
  table.data-table th {{
    background: #ecfdf5;
    color: #065f46;
    font-weight: 700;
    padding: 5px 7px;
    font-size: 9.5px;
    text-align: left;
    border: 1px solid #a7f3d0;
  }}
  table.data-table td {{
    padding: 4px 7px;
    font-size: 9.5px;
    border: 1px solid #e2e8f0;
  }}
  .weather-box {{
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    padding: 6px 9px;
    font-size: 9.5px;
    margin-bottom: 8px;
  }}
  .advisory-box {{
    background: #f0fdf4;
    border: 1px solid #a7f3d0;
    border-radius: 5px;
    padding: 8px 10px;
    margin-bottom: 8px;
  }}
  .crop-header {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px dashed #a7f3d0;
    padding-bottom: 5px;
    margin-bottom: 6px;
  }}
  .crop-name {{
    font-size: 15px;
    font-weight: 700;
    color: #047857;
  }}
  .fit-badge {{
    background: #059669;
    color: #ffffff;
    font-size: 10px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 10px;
  }}
  .grid-4 {{
    display: flex;
    gap: 6px;
  }}
  .fert-card {{
    flex: 1;
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 4px;
    padding: 4px 6px;
  }}
  .fert-lbl {{
    color: #64748b;
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
  }}
  .fert-val {{
    color: #1e293b;
    font-weight: 600;
    font-size: 9.5px;
    margin-top: 1px;
  }}
  .irrig-box {{
    background: #ffffff;
    border: 1px solid #bae6fd;
    border-left: 3px solid #0284c7;
    border-radius: 4px;
    padding: 5px 7px;
    font-size: 9px;
    margin-top: 5px;
  }}
  .warning-box {{
    background: #fffbeb;
    border-left: 3px solid #f59e0b;
    padding: 3px 6px;
    font-size: 9px;
    color: #92400e;
    margin-top: 4px;
    border-radius: 2px;
  }}
  .disclaimer {{
    margin-top: 8px;
    font-size: 8px;
    color: #64748b;
    line-height: 1.35;
    border-top: 1px solid #e2e8f0;
    padding-top: 5px;
  }}
</style>
</head>
<body>

  <!-- HEADER -->
  <div class="header-container">
    <div>
      <div class="brand-title">Cropy - {_p(title_txt)}</div>
      <div class="subtitle">{_p(sub_txt)}</div>
    </div>
    <div class="header-meta">
      <b>{_p(rep_id_lbl)}</b> SESS-{sid:04d}<br/>
      <b>{_p(gen_lbl)}</b> {now.strftime('%d %b %Y, %I:%M %p')}
    </div>
  </div>

  <!-- 1. SESSION DETAILS -->
  <div class="section-title">{'১. সেশনের সাধারণ বিবরণ' if is_bn else '1. SESSION DETAILS'}</div>
  <table class="meta-table">
    <tr>
      <td class="lbl">{'সেশন কোড:' if is_bn else 'Session code:'}</td>
      <td class="val"><b>{_p(session.get("session_code"))}</b></td>
      <td class="lbl">{'জেলা:' if is_bn else 'District:'}</td>
      <td class="val">{district_str}</td>
    </tr>
    <tr>
      <td class="lbl">{'শুরুর সময়:' if is_bn else 'Started:'}</td>
      <td class="val">{_p(start_txt)}</td>
      <td class="lbl">{'সময়কাল:' if is_bn else 'Duration:'}</td>
      <td class="val">{_p(duration)}</td>
    </tr>
    <tr>
      <td class="lbl">{'মোট নমুনা:' if is_bn else 'Samples:'}</td>
      <td class="val">{_p(session.get("total_samples"))}</td>
      <td class="lbl">{'তথ্যের উৎস:' if is_bn else 'Data source:'}</td>
      <td class="val"><b>{_p(mode_txt)}</b></td>
    </tr>
  </table>

  <!-- 2. BALANCED SOIL VALUES -->
  <div class="section-title">{'২. ভারসাম্যপূর্ণ মাটির মান (IQR আউটলায়ার ফিল্টারিং ও সুষম মান)' if is_bn else '2. BALANCED SOIL VALUES (IQR OUTLIER FILTER + MEAN/MEDIAN BLEND)'}</div>
  <table class="data-table">
    <thead>
      <tr>
        <th style="width: 25%;">{'প্যারামিটার' if is_bn else 'Parameter'}</th>
        <th style="width: 20%;">{'পরিমাপকৃত মান' if is_bn else 'Value'}</th>
        <th style="width: 55%;">{'কৃষি বিশ্লেষণ ও মন্তব্য' if is_bn else 'Interpretation'}</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>{'মাটির আর্দ্রতা' if is_bn else 'Soil moisture'}</td>
        <td><b>{bm if bm is not None else '-'}%</b></td>
        <td>{m_interp}</td>
      </tr>
      <tr>
        <td>{'মাটির pH মাত্রা' if is_bn else 'Soil pH'}</td>
        <td><b>{bp if bp is not None else '-'}</b></td>
        <td>{p_interp}</td>
      </tr>
      <tr>
        <td>{'সেন্সর তাপমাত্রা' if is_bn else 'Probe temperature'}</td>
        <td><b>{bt if bt is not None else '-'}&deg;C</b></td>
        <td>{t_interp}</td>
      </tr>
    </tbody>
  </table>

  <!-- 3. WEATHER CONTEXT -->
  <div class="section-title">{'৩. স্থানীয় আবহাওয়ার পূর্বাভাস ও প্রভাব' if is_bn else '3. LOCAL WEATHER CONTEXT'}</div>
  {weather_html}

  <!-- 4. ADVISORY -->
  <div class="section-title">{'৪. প্রস্তাবিত ফসল, সার প্রয়োগ ও সেচ নির্দেশিকা' if is_bn else '4. CROP, FERTILISER & IRRIGATION ADVISORY'}</div>
  {advisory_html}

  <!-- DISCLAIMER -->
  <div class="disclaimer">
    {disclaimer_text}
  </div>

</body>
</html>
"""


def _generate_pdf_reportlab(
    session: Dict[str, Any],
    advice: Optional[Dict[str, Any]],
    weather: Optional[Dict[str, Any]],
    district: str = "Dhaka",
    lang: str = "en",
) -> str:
    """ReportLab fallback generator."""
    sid = session["id"]
    is_bn = (lang == "bn")
    path = os.path.join(REPORTS_DIR, f"report_session_{sid}_{lang}.pdf")

    if is_bn:
        _ensure_bengali_font()
        f_norm = FONT_NAME_BN if FONT_NAME_BN in _registered_fonts else "Helvetica"
        f_bold = FONT_NAME_BN if FONT_NAME_BN in _registered_fonts else "Helvetica-Bold"
    else:
        f_norm = "Helvetica"
        f_bold = "Helvetica-Bold"

    doc = SimpleDocTemplate(path, pagesize=A4, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36)
    ss = getSampleStyleSheet()
    title = ParagraphStyle("t", parent=ss["Normal"], fontName=f_bold, fontSize=16, leading=20, textColor=DARK)
    sub = ParagraphStyle("s", parent=ss["Normal"], fontName=f_norm, fontSize=8.5, leading=11, textColor=PRIMARY)
    h = ParagraphStyle("h", parent=ss["Normal"], fontName=f_bold, fontSize=10.5, leading=13.5, textColor=DARK)
    body = ParagraphStyle("b", parent=ss["Normal"], fontName=f_norm, fontSize=8, leading=11, textColor=TEXT)
    bold = ParagraphStyle("bb", parent=body, fontName=f_bold)
    lab = ParagraphStyle("l", parent=ss["Normal"], fontName=f_bold, fontSize=7.5, leading=9.5, textColor=MUTED)
    small = ParagraphStyle("sm", parent=body, fontSize=7, leading=9.5, textColor=MUTED)

    story = []
    now = datetime.now()

    title_txt = "স্মার্ট সয়েল ড্যাশবোর্ড - লাইভ মাটি পরীক্ষা রিপোর্ট" if is_bn else "Smart Soil Analysis - Live Soil Test Report"
    sub_txt = "আইওটি ভিত্তিক মাটি পরীক্ষা, আবহাওয়া পরিস্থিতি এবং এআই সার-সেচ পরামর্শ" if is_bn else "IoT-based soil testing, weather context and advisory"
    rep_id_lbl = "রিপোর্ট আইডি:" if is_bn else "REPORT ID:"
    gen_lbl = "তৈরির তারিখ:" if is_bn else "GENERATED:"

    head = Table(
        [[Paragraph(title_txt, title),
          Paragraph(f"<b>{rep_id_lbl}</b> SESS-{sid:04d}<br/><b>{gen_lbl}</b> {now.strftime('%d %b %Y, %I:%M %p')}", body)],
         [Paragraph(sub_txt, sub), ""]],
        colWidths=[350, 172],
    )
    head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("ALIGN", (1, 0), (1, -1), "RIGHT")]))
    story += [head, Spacer(1, 8), HRFlowable(width="100%", thickness=2, color=PRIMARY, spaceAfter=10)]

    mode = session.get("mode") or "simulated"
    if is_bn:
        mode_txt = ("হার্ডওয়্যার প্রোব (সিরিয়াল/ওয়াই-ফাই)" if mode == "hardware"
                    else "ম্যানুয়াল ক্যালিব্রেটেড এন্ট্রি" if mode == "manual_entry"
                    else "সিমুলেটেড নমুনা ডেটা (প্রোব সংযুক্ত ছিল না)")
    else:
        mode_txt = ("Hardware probe (serial/Bluetooth)" if mode == "hardware"
                    else "Manual calibrated entry" if mode == "manual_entry"
                    else "SIMULATED data - no physical probe was connected")

    start, end = session.get("start_time"), session.get("end_time")
    start_txt = start or "-"
    try:
        start_txt = datetime.fromisoformat(start).strftime("%Y-%m-%d %H:%M:%S UTC")
    except Exception:
        pass
    duration = "-"
    try:
        if start and end:
            secs = int((datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds())
            duration = f"{secs // 60} মিনিট {secs % 60} সেকেন্ড" if is_bn else f"{secs // 60} min {secs % 60} sec"
    except Exception:
        pass

    story += [Paragraph("১. সেশনের সাধারণ বিবরণ" if is_bn else "1. SESSION DETAILS", h), Spacer(1, 4)]
    meta = Table([
        [Paragraph("সেশন কোড:" if is_bn else "Session code:", lab), Paragraph(_p(session.get("session_code")), bold),
         Paragraph("জেলা:" if is_bn else "District:", lab), Paragraph(_p(district) + (", বাংলাদেশ" if is_bn else ", Bangladesh"), body)],
        [Paragraph("শুরুর সময়:" if is_bn else "Started:", lab), Paragraph(_p(start_txt), body),
         Paragraph("সময়কাল:" if is_bn else "Duration:", lab), Paragraph(_p(duration), body)],
        [Paragraph("মোট নমুনা:" if is_bn else "Samples:", lab), Paragraph(_p(session.get("total_samples")), body),
         Paragraph("তথ্যের উৎস:" if is_bn else "Data source:", lab), Paragraph(_p(mode_txt), bold if mode == "simulated" else body)],
    ], colWidths=[80, 180, 80, 182])
    meta.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), BG), ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#f1f5f9")),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story += [meta, Spacer(1, 10)]

    story += [Paragraph("২. ভারসাম্যপূর্ণ মাটির মান (IQR আউটলায়ার ফিল্টারিং ও সুষম মান)" if is_bn else "2. BALANCED SOIL VALUES (IQR OUTLIER FILTER + MEAN/MEDIAN BLEND)", h), Spacer(1, 4)]
    bm, bp, bt = session.get("balanced_moisture"), session.get("balanced_ph"), session.get("balanced_temperature")
    if bm is None:
        story.append(Paragraph("এই সেশনে কোনো নমুনা সংগৃহীত হয়নি।" if is_bn else "No samples were collected in this session, so no values could be computed.", body))
    else:
        if is_bn:
            m_interp = "বেশিরভাগ ফসলের চাষের জন্য সন্তোষজনক আর্দ্রতা।" if bm >= 55 else "মাটিতে আর্দ্রতা কম; সম্পূরক সেচ প্রয়োজন।"
            if bp is not None:
                if 6.0 <= bp <= 7.3:
                    p_interp = "চমৎকার নিরপেক্ষ pH (পুষ্টি গ্রহণের জন্য আদর্শ স্তর)।"
                elif bp < 5.5:
                    p_interp = "তীব্র অম্লীয় মাটি (চুন বা ডলোমাইট প্রয়োগ সুপারিশকৃত)।"
                elif bp < 6.0:
                    p_interp = "সামান্য অম্লীয় মাটি (অধিকাংশ ফসলের জন্য সহনশীল)।"
                else:
                    p_interp = "ক্ষারীয় মাটি (জিপসাম ও জৈব সার প্রয়োগের পরামর্শ)।"
            else:
                p_interp = "-"
            t_interp = f"{session.get('outliers_filtered', 0)}টি আউটলায়ার নমুনা স্বয়ংক্রিয়ভাবে বর্জন করা হয়েছে।"

            rows = [
                [Paragraph("<b>প্যারামিটার</b>", bold), Paragraph("<b>পরিমাপকৃত মান</b>", bold), Paragraph("<b>কৃষি বিশ্লেষণ ও মন্তব্য</b>", bold)],
                [Paragraph("মাটির আর্দ্রতা", body), Paragraph(f"<b>{bm}%</b>", bold), Paragraph(m_interp, body)],
                [Paragraph("মাটির pH মাত্রা", body), Paragraph(f"<b>{bp}</b>", bold), Paragraph(p_interp, body)],
                [Paragraph("সেন্সর তাপমাত্রা", body), Paragraph(f"<b>{bt}&deg;C</b>", bold), Paragraph(t_interp, body)],
            ]
        else:
            rows = [
                [Paragraph("<b>Parameter</b>", bold), Paragraph("<b>Value</b>", bold), Paragraph("<b>Interpretation</b>", bold)],
                [Paragraph("Soil moisture", body), Paragraph(f"<b>{bm}%</b>", bold),
                 Paragraph("Adequate for most crops." if bm >= 55 else "Low moisture; supplemental irrigation may be needed.", body)],
                [Paragraph("Soil pH", body), Paragraph(f"<b>{bp}</b>", bold), Paragraph(_p(get_ph_interpretation(bp)), body)],
                [Paragraph("Probe temperature", body), Paragraph(f"<b>{bt}&deg;C</b>", bold),
                 Paragraph(f"{_p(session.get('outliers_filtered', 0))} outlier sample(s) discarded.", body)],
            ]

        t = Table(rows, colWidths=[130, 90, 302])
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), LIGHT), ("BOX", (0, 0), (-1, -1), 0.5, BORDER),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
            ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.append(t)
    story.append(Spacer(1, 10))

    story += [Paragraph("৩. স্থানীয় আবহাওয়ার পূর্বাভাস ও প্রভাব" if is_bn else "3. LOCAL WEATHER CONTEXT", h), Spacer(1, 4)]
    if weather:
        rp = float(weather.get("rainfall_probability") or 0)
        if is_bn:
            wtxt = (f"<b>{_p(weather.get('city'))}:</b> তাপমাত্রা {_p(weather.get('temperature'))}&deg;C, "
                    f"আর্দ্রতা {_p(weather.get('humidity'))}%, অবস্থা: <i>{_p(weather.get('condition'))}</i>। "
                    f"<b>আগামী ২৪ ঘণ্টায় বৃষ্টির সর্বোচ্চ সম্ভাবনা:</b> {rp}%। ")
            wtxt += ("<font color='#b91c1c'><b>বৃষ্টির প্রবল সম্ভাবনা রয়েছে</b> — সেচ পাম্প চালানো সাময়িক স্থগিত রাখুন।</font>" if rp > 40
                     else "<font color='#047857'>বৃষ্টির সম্ভাবনা কম; স্বাভাবিক সেচ চক্র অনুসরণ করুন।</font>")
            wtxt += f"<br/><font size='7' color='#64748b'>উৎস: {_p(weather.get('source_label'))}</font>"
        else:
            wtxt = (f"<b>{_p(weather.get('city'))}:</b> {_p(weather.get('temperature'))}&deg;C, "
                    f"{_p(weather.get('humidity'))}% humidity, <i>{_p(weather.get('condition'))}</i>. "
                    f"<b>Max rain probability (next 24 h):</b> {rp}%. ")
            wtxt += ("<font color='#b91c1c'><b>High chance of rain</b> - consider delaying pumping.</font>" if rp > 40
                     else "<font color='#047857'>Low rain probability; follow the normal irrigation schedule.</font>")
            wtxt += f"<br/><font size='7' color='#64748b'>Source: {_p(weather.get('source_label'))}</font>"
    else:
        wtxt = "রিপোর্ট তৈরির সময় আবহাওয়ার তথ্য উপলব্ধ ছিল না।" if is_bn else "Weather data was not available when this report was generated."
    wt = Table([[Paragraph(wtxt, body)]], colWidths=[522])
    wt.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), BG), ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                            ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    story += [wt, Spacer(1, 10)]

    story += [Paragraph("৪. প্রস্তাবিত ফসল, সার প্রয়োগ ও সেচ নির্দেশিকা" if is_bn else "4. CROP, FERTILISER & IRRIGATION ADVISORY", h), Spacer(1, 4)]
    if advice:
        fp = advice.get("fertilizer_plan") or {}
        fp_bn = advice.get("fertilizer_plan_bn") or {}
        ip = advice.get("irrigation_plan") or {}
        ip_bn = advice.get("irrigation_plan_bn") or {}
        fit = advice.get("fit_score")

        crop_raw = advice.get("recommended_crop", "")
        crop_name = (advice.get("recommended_crop_bn") or CROP_NAMES_BN.get(crop_raw, crop_raw)) if is_bn else crop_raw
        fit_txt = (f" (ফিট স্কোর: {fit}%)" if is_bn else f" (fit score: {fit}%)") if fit is not None else ""

        if is_bn:
            method_lbl = advice.get("method_label_bn") or ("গুগল জেমিনাই এআই" if advice.get("method") == "gemini" else "ডেটাসেট পরিসংখ্যান ও এআই বিশ্লেষণ")
            urea_val = fp_bn.get("urea") or fp.get("urea")
            tsp_val = fp_bn.get("tsp") or fp.get("tsp")
            mop_val = fp_bn.get("mop") or fp.get("mop")
            comp_val = fp_bn.get("organic_compost") or fp.get("organic_compost")
            irrig_st = ip_bn.get("status") or ip.get("status")
            irrig_adv = ip_bn.get("advice") or ip.get("advice")

            rows = [
                [Paragraph("<b>প্রস্তাবিত ফসল:</b>", bold),
                 Paragraph(f"<font color='#059669' size='11'><b>{_p(crop_name)}</b></font>{_p(fit_txt)}", bold)],
                [Paragraph("বিশ্লেষণ পদ্ধতি:", lab), Paragraph(_p(method_lbl), body)],
                [Paragraph("ইউরিয়া (N):", lab), Paragraph(_p(urea_val), body)],
                [Paragraph("টিএসপি (P):", lab), Paragraph(_p(tsp_val), body)],
                [Paragraph("এমওপি (K):", lab), Paragraph(_p(mop_val), body)],
                [Paragraph("জৈব সার:", lab), Paragraph(_p(comp_val), body)],
                [Paragraph("<b>সেচ পরিকল্পনা:</b>", bold), Paragraph(f"<b>{_p(irrig_st)}</b><br/>{_p(irrig_adv)}", body)],
            ]
            warn_list = advice.get("risk_warnings_bn") or advice.get("risk_warnings") or []
            for w in warn_list:
                rows.append([Paragraph("সতর্কতা নোট:", lab), Paragraph(_p(w), body)])
        else:
            rows = [
                [Paragraph("<b>Suggested crop:</b>", bold),
                 Paragraph(f"<font color='#059669' size='11'><b>{_p(advice.get('recommended_crop'))}</b></font>{_p(fit_txt)}", bold)],
                [Paragraph("Method:", lab), Paragraph(_p(advice.get("method_label")), body)],
                [Paragraph("Urea (N):", lab), Paragraph(_p(fp.get("urea")), body)],
                [Paragraph("TSP (P):", lab), Paragraph(_p(fp.get("tsp")), body)],
                [Paragraph("MoP (K):", lab), Paragraph(_p(fp.get("mop")), body)],
                [Paragraph("Organic compost:", lab), Paragraph(_p(fp.get("organic_compost")), body)],
                [Paragraph("<b>Irrigation:</b>", bold), Paragraph(f"<b>{_p(ip.get('status'))}</b><br/>{_p(ip.get('advice'))}", body)],
            ]
            for w in advice.get("risk_warnings") or []:
                rows.append([Paragraph("Risk note:", lab), Paragraph(_p(w), body)])

        at = Table(rows, colWidths=[110, 412])
        at.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), LIGHT), ("BOX", (0, 0), (-1, -1), 0.5, BORDER),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#f1f5f9")),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
        story.append(at)
    else:
        story.append(Paragraph("এই সেশনের জন্য এখনও কোনো পরামর্শ তৈরি করা হয়নি। "
                               "অ্যাপে 'পরামর্শ তৈরি করুন' বোতামে চাপ দিন এবং পুনরায় রিপোর্ট ডাউনলোড করুন।" if is_bn
                               else "No advisory has been generated for this session yet. "
                               "Press \"Generate Advisory\" in the app, then download the report again.", body))
    story.append(Spacer(1, 14))

    disclaimer_text = (
        "<b>সতর্কবার্তা:</b> এই প্রতিবেদনটি উপরিউক্ত পরিমাপকৃত তথ্যের ভিত্তিতে স্বয়ংক্রিয়ভাবে তৈরি করা হয়েছে। "
        "উল্লেখিত সারের মাত্রা প্রতি বিঘা (৩৩ শতক) জমির জন্য প্রাক্কলিত এবং স্থানীয় জাত ও ভূমির ধরনের উপর নির্ভর করে কম-বেশি হতে পারে। "
        "মাঠে সার প্রয়োগের পূর্বে আপনার স্থানীয় উপসহকারী কৃষি কর্মকর্তা (SAAO)-এর সাথে পরামর্শ করুন।"
        if is_bn else
        "<b>NOTE:</b> This report was generated automatically from the readings above. "
        "Values marked as simulated were not measured in a real field. Fertiliser doses are indicative figures "
        "per bigha (33 decimals), not a certified soil-lab prescription. Consult your local Upazila Agriculture "
        "Officer before applying any input."
    )
    story.append(Paragraph(disclaimer_text, small))

    doc.build(story)
    return path


def generate_session_pdf(
    session: Dict[str, Any],
    advice: Optional[Dict[str, Any]],
    weather: Optional[Dict[str, Any]],
    district: str = "Dhaka",
    lang: str = "en",
) -> str:
    """
    Generate an A4 diagnostic PDF report for `session`.
    First attempts headless Chromium (Edge/Chrome) for native HarfBuzz Bengali text shaping.
    Falls back to ReportLab if no browser is found or if conversion fails.
    """
    sid = session["id"]
    path = os.path.join(REPORTS_DIR, f"report_session_{sid}_{lang}.pdf")

    browser = _find_browser()
    if browser:
        try:
            html_content = _build_html_report(session, advice, weather, district=district, lang=lang)
            html_path = os.path.join(REPORTS_DIR, f"report_session_{sid}_{lang}.html")
            with open(html_path, "w", encoding="utf-8") as f:
                f.write(html_content)

            cmd = [
                browser,
                "--headless=new",
                "--disable-gpu",
                "--no-pdf-header-footer",
                f"--print-to-pdf={path}",
                html_path,
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
            if res.returncode == 0 and os.path.isfile(path) and os.path.getsize(path) > 1000:
                print(f"[PDF] Generated perfectly via Chromium ({os.path.basename(browser)}): {path}")
                return path
            else:
                print(f"[PDF] Chromium failed (code {res.returncode}): {res.stderr[:200]}, falling back to ReportLab")
        except Exception as ex:
            print(f"[PDF] Chromium render exception: {ex}, falling back to ReportLab")

    # Fallback to ReportLab
    return _generate_pdf_reportlab(session, advice, weather, district=district, lang=lang)
