import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/31: show the team on every worked day in Hours, not only on
# days the person was moved off their usual team.
c = replace_once(c,
"""        const teamTag = dayTeam !== team
          ? '<div class="hrs-day-time" style="color:' + _pentaTeamColor(dayTeam, '#6b7280') + ';font-weight:700">' + _audEsc(dayTeam) + '</div>'
          : '';""",
"""        const teamTag = dayTeam
          ? '<div class="hrs-day-time" style="color:' + _pentaTeamColor(dayTeam, '#6b7280') + ';font-weight:700">' + _audEsc(dayTeam) + '</div>'
          : '';""", 'team every day')
save(c)
print('ok')
