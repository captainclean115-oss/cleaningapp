"""Refresh the two morning modules in the single-file Penta app."""
from pathlib import Path
tools = Path(__file__).resolve().parent
page = tools.parent/'index.html'
text = page.read_text()
a, b = '// BEGIN PENTA MORNING', '// END PENTA MORNING'
assert text.count(a) == text.count(b) == 1
source = '\n'.join((tools/name).read_text() for name in ['morning.js','morning-board.js'])
page.write_text(text[:text.index(a)] + a+'\n'+source+b+text[text.index(b)+len(b):])
