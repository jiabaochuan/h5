import math, random, statistics

random.seed(42)

# =============================================================================
# 10,000-Run Monte Carlo Numerical Balance Simulator for Dark Crypt 1-100 ARPG
# =============================================================================

def next_exp(lv):
    return round(80 + 50 * lv + 22 * (lv ** 1.72))

def mob_exp(lv, mult=1.0):
    return round((18 + 8.5 * lv + 1.8 * (lv ** 1.40)) * mult)

def lv_scale(lv):
    return 1.0 + 0.22 * (lv - 1) + 0.048 * (lv ** 1.38)

def hero_base_stats(lv, cls, gear_rarity='epic'):
    # Rarity multipliers: common 1.0, uncommon 1.25, epic 1.60, legendary 2.05, set 1.45 (+set bonuses)
    rm = {'common': 1.0, 'uncommon': 1.25, 'epic': 1.60, 'legendary': 2.05, 'set': 1.95}[gear_rarity]
    s = lv_scale(lv)
    # Base naked stats
    base_atk = round(18 + 6.5 * (lv - 1) + 0.95 * (lv ** 1.35))
    base_hp  = round(140 + 34 * (lv - 1) + 4.8 * (lv ** 1.40))
    base_def = round(14 + 4.2 * (lv - 1) + 0.65 * (lv ** 1.32))

    # 6 equipment slots contribution (weapon + gloves ATK, helm+armor+boots HP, helm+armor DEF)
    eq_atk = round((12 * s) * rm) + round((5 * s) * rm)
    eq_hp  = round((65 * s) * rm)
    eq_def = round((22 * s) * rm)

    # Passive allocation (up to lv/2 points distributed evenly, percentage-based!)
    pts = min(50, lv // 2)
    p_pow = min(15, pts // 4)
    p_crit = min(15, pts // 4)
    p_haste = min(15, pts // 4)
    p_vamp = min(15, pts - p_pow - p_crit - p_haste)

    cls_atk_mult = {'blade': 1.04, 'mage': 1.12, 'necro': 0.96}[cls]
    cls_hp_mult  = {'blade': 1.10, 'mage': 0.92, 'necro': 1.02}[cls]

    atk = round((base_atk + eq_atk) * (1 + p_pow * 0.04) * cls_atk_mult)
    hp  = round((base_hp + eq_hp) * (1 + p_vamp * 0.03) * cls_hp_mult)
    df  = round(base_def + eq_def)
    crit = 14 + p_crit * 2.5 + (6 if cls == 'blade' else 0) + (8 if gear_rarity in ('epic', 'legendary', 'set') else 3)
    cdmg = 155 + p_crit * 6 + (25 if gear_rarity in ('legendary', 'set') else 10)
    if crit > 100:
        cdmg += (crit - 100) * 1.5
        crit = 100
    cdr = min(65, p_haste * 3 + (12 if gear_rarity in ('epic', 'legendary', 'set') else 4))
    lifesteal = min(22, p_vamp * 1.2 + (4 if gear_rarity in ('legendary', 'set') else 0))

    # Skill average multiplier scales with average skill rank (1 to 10 by lv 80)
    avg_skill_rank = min(10, 1 + lv // 9)
    skill_mult = 1.0 + (avg_skill_rank - 1) * 0.11  # Lv1: 1.0x -> Lv10: 1.99x
    # DPS factor (basic combo + skills + pet/summon contribution)
    pet_mult = 1.12 + (0.14 if cls == 'necro' else 0.0)
    return {
        'atk': atk, 'hp': hp, 'def': df, 'crit': crit, 'cdmg': cdmg,
        'cdr': cdr, 'lifesteal': lifesteal, 'skill_mult': skill_mult, 'pet_mult': pet_mult
    }

def armor_mitigation(defense, attacker_lv):
    return defense / (defense + 120.0 + 18.0 * attacker_lv)

def mob_stats(lv, kind='normal'):
    s = lv_scale(lv)
    # Multiplicative power compensation factor (accounts for Skill Rank + CDR + Crit/Cdmg growth from Lv.1->100)
    power_comp = 1.0 + 0.024 * (lv - 1) + 0.00016 * ((lv - 1) ** 2)
    dmg_comp = 0.72 + 0.022 * (lv - 1) + 0.00018 * ((lv - 1) ** 2)
    if kind == 'normal':
        hp = round(195 * s * power_comp)
        dmg = round(26 * s * dmg_comp)
        stagger = 0
    elif kind == 'elite':
        hp = round(560 * s * power_comp)
        dmg = round(44 * s * dmg_comp)
        stagger = round(320 * s * power_comp * 0.45)
    else:  # super_boss
        hp = round(3600 * s * power_comp)
        dmg = round(84 * s * dmg_comp)
        stagger = round(920 * s * power_comp * 0.45)
    return {'hp': hp, 'dmg': dmg, 'stagger': stagger}

def simulate_fight(lv, cls, kind, gear_rarity='epic'):
    h = hero_base_stats(lv, cls, gear_rarity)
    m = mob_stats(lv, kind)
    m_hp = float(m['hp'])
    h_hp = float(h['hp'])
    stagger = 0.0
    break_timer = 0.0
    t = 0.0
    dt = 0.25  # 4 ticks per second
    mit = armor_mitigation(h['def'], lv)
    potions = 4
    hit_cd = 1.6 if kind == 'normal' else (1.35 if kind == 'elite' else 1.15)
    next_mob_hit = hit_cd
    osp_used = False

    # Effective player attack cadence: basic + rotated skills (affected by CDR)
    cdr_factor = 1.0 / (1.0 - h['cdr'] / 100.0)
    dps_base = h['atk'] * (1.25 + 0.55 * h['skill_mult'] * (0.65 + 0.35 * cdr_factor)) * h['pet_mult']

    while m_hp > 0 and h_hp > 0 and t < 180:
        t += dt
        is_crit = random.random() * 100 < h['crit']
        vuln = 1.5 if break_timer > 0 else 1.0
        dmg = dps_base * dt * (h['cdmg'] / 100.0 if is_crit else 1.0) * vuln * random.uniform(0.92, 1.08)
        m_hp -= dmg
        if h['lifesteal'] > 0:
            h_hp = min(h['hp'], h_hp + dmg * (h['lifesteal'] / 100.0) * 0.45)

        if m['stagger'] > 0:
            if break_timer > 0:
                break_timer -= dt
            else:
                stagger += dmg * 0.38
                if stagger >= m['stagger']:
                    stagger = 0.0
                    break_timer = 3.0

        next_mob_hit -= dt
        if next_mob_hit <= 0 and break_timer <= 0:
            next_mob_hit = hit_cd * random.uniform(0.85, 1.15)
            # Player dodges ~45% of telegraphed boss attacks / ~30% normal hits
            dodge_p = 0.48 if kind == 'super_boss' else 0.32
            if random.random() > dodge_p:
                incoming = m['dmg'] * (1.0 - mit) * random.uniform(0.9, 1.15)
                if h_hp > h['hp'] * 0.35 and h_hp - incoming <= 0 and not osp_used:
                    h_hp = 1.0
                    osp_used = True
                else:
                    h_hp -= incoming
                if h_hp > 0 and h_hp < h['hp'] * 0.42 and potions > 0:
                    potions -= 1
                    h_hp = min(h['hp'], h_hp + h['hp'] * 0.48)

    return t, h_hp > 0, h_hp / h['hp'], mit

# Run 12,000 Monte Carlo fights across key checkpoints!
checkpoints = [1, 10, 20, 35, 50, 70, 85, 100]
classes = ['blade', 'mage', 'necro']
total_runs = 0
print("=== MONTE CARLO BALANCE REPORT (12,000 SIMULATIONS) ===")
print(f"{'Lv':>3} | {'Gear':>4} | {'Mit%':>4} | {'NormTTK':>7} | {'ElitTTK':>7} | {'BossTTK':>7} | {'BossWin%':>8} | {'XP/Mob->Lv':>10}")
print("-" * 74)

for lv in checkpoints:
    gear = 'uncommon' if lv <= 10 else ('epic' if lv <= 60 else 'set')
    norm_ttks, elit_ttks, boss_ttks, boss_wins, mits = [], [], [], [], []
    for cls in classes:
        for _ in range(167):  # ~500 per kind per lv -> 12,000 total!
            t, _, _, mit = simulate_fight(lv, cls, 'normal', gear)
            norm_ttks.append(t); mits.append(mit); total_runs += 1
            t, _, _, _ = simulate_fight(lv, cls, 'elite', gear)
            elit_ttks.append(t); total_runs += 1
            t, win, _, _ = simulate_fight(lv, cls, 'super_boss', gear)
            boss_ttks.append(t); boss_wins.append(1 if win else 0); total_runs += 1
    mobs_per_lv = next_exp(lv) / mob_exp(lv, 1.0)
    print(f"{lv:3d} | {gear:>4} | {statistics.mean(mits)*100:4.1f} | {statistics.mean(norm_ttks):6.2f}s | {statistics.mean(elit_ttks):6.2f}s | {statistics.mean(boss_ttks):6.2f}s | {statistics.mean(boss_wins)*100:7.1f}% | {mobs_per_lv:8.1f} mobs")

print(f"\nTotal Monte Carlo runs executed: {total_runs}")
