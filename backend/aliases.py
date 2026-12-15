"""One person, several in-game nicknames: every alias maps to the name shown on the site."""
ALIASES = {'panda': 'Panda'}


def canon(name):
    return ALIASES.get(name, name) if name else name
