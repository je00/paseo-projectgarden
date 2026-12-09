"""Resolve the terminal language and render English or Simplified Chinese messages."""
from contextlib import contextmanager
from contextvars import ContextVar
from functools import lru_cache, partial
from importlib import import_module
import os
import re

_current = ContextVar('pg_terminal_language', default=None)


def known_language(value):
    """Recognize language tags independently of encoding and region."""
    if isinstance(value, str):
        base = re.split(r'[-_.@]', value.strip(), maxsplit=1)[0].lower()
        if base in ('en', 'zh'):
            return base
    return None


def resolve(project=None, environ=None):
    env = os.environ if environ is None else environ
    choices = (env.get('PG_LANG'), project, env.get('LC_ALL'), env.get('LC_MESSAGES'), env.get('LANG'))
    return next((language for value in choices if (language := known_language(value))), 'en')


def language():
    return _current.get() or resolve()


@contextmanager
def using(language_code):
    token = _current.set(language_code)
    try:
        yield
    finally:
        _current.reset(token)


@lru_cache(maxsize=None)
def _catalog(module):
    name = 'pgtool.locale_zh.' + module
    try:
        return import_module(name).MESSAGES
    except ModuleNotFoundError as error:
        if error.name != name:
            raise
        return {}


def _translate(module, english, *, fixed=None, **values):
    text = _catalog(module).get(english, english) if (fixed or language()) == 'zh' else english
    return text.format(**values) if values else text


def translator(module, *, fixed=None):
    """Bind runtime translation to a source module's catalog."""
    return partial(_translate, module.rsplit('.', 1)[-1], fixed=fixed)


def tn(translate, singular, plural, n):
    return translate(singular if n == 1 or language() == 'zh' else plural, n=n)
