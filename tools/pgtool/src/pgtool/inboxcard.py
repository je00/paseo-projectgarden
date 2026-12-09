"""Question card validation, Markdown fences, and readable projections."""
import json

from . import parse
from .i18n import translator, using


t = translator(__name__)
QUESTIONS = 'pg-questions'
ANSWERS = 'pg-answers'
# ECMAScript TrimString whitespace and line terminators.
TRIM = (' \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007'
        '\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')


class InvalidCard(ValueError):
    pass


def _tag(line):
    match = parse.MARKDOWN_FENCE.fullmatch(line)
    return match[2].strip(' \t') if match else None


def has_questions(body):
    if QUESTIONS not in body:
        return False
    open_fence = ''
    for line, _, fence in parse.markdown_lines(body):
        if not open_fence and fence and _tag(line) == QUESTIONS:
            return True
        open_fence = fence
    return False


def _json(raw):
    def object_from(pairs):
        value = {}
        for key, entry in pairs:
            if key in value:
                raise InvalidCard(t('duplicate field {field}', field=repr(key)))
            value[key] = entry
        return value

    def reject_constant(value):
        raise InvalidCard(t('expected valid JSON, found {value}', value=value))

    try:
        return json.loads(raw, object_pairs_hook=object_from, parse_constant=reject_constant)
    except InvalidCard:
        raise
    except json.JSONDecodeError as error:
        raise InvalidCard(t('expected valid JSON at line {line}, column {column}',
                            line=error.lineno, column=error.colno)) from None
    except (RecursionError, ValueError):
        raise InvalidCard(t('expected valid JSON')) from None


def _fence_content(body, tag):
    lines = list(parse.markdown_lines(body or ''))
    first, last = lines[0], lines[-1]
    if (_tag(first[0]) != tag or not last[1] or last[2]
            or any(not fence for _, _, fence in lines[:-1])):
        raise InvalidCard(t('expected one complete {tag} fence', tag=tag))
    return _json('\n'.join(line for line, _, _ in lines[1:-1]))


def _fenced(tag, value):
    return '```' + tag + '\n' + json.dumps(value, ensure_ascii=False, indent=2) + '\n```'


def _problem(path, message):
    raise InvalidCard(f'{path}: {message}' if path else message)


def _field(path, key):
    return f'{path}.{key}' if path else key


def _fields(value, path, required, optional=()):
    if not isinstance(value, dict):
        _problem(path, t('expected an object'))
    for key in required:
        if key not in value:
            _problem(_field(path, key), t('required field'))
    for key in value:
        if key not in required and key not in optional:
            _problem(path, t('unrecognized field {field}', field=repr(key)))


def _list(value, path, *, nonempty=False):
    if not isinstance(value, list):
        _problem(path, t('expected an array'))
    if nonempty and not value:
        _problem(path, t('expected at least one entry'))
    return value


def _string(value, path, normalize, *, nonempty=True):
    if not isinstance(value, str):
        _problem(path, t('expected a string'))
    try:
        value.encode('utf-8')
    except UnicodeEncodeError:
        _problem(path, t('expected valid Unicode text'))
    trimmed = value.strip(TRIM)
    if nonempty and not trimmed:
        _problem(path, t('expected nonempty text'))
    if not normalize and value != trimmed:
        _problem(path, t('remove leading and trailing whitespace'))
    return trimmed


def _strings(value, path, keys, normalize):
    return {key: _string(value[key], _field(path, key), normalize) for key in keys if key in value}


def _option(value, path, normalize):
    _fields(value, path, ('label',), ('recommended', 'reason'))
    option = _strings(value, path, ('label',), normalize)
    if 'recommended' in value:
        if not isinstance(value['recommended'], bool):
            _problem(f'{path}.recommended', t('expected true or false'))
        option['recommended'] = value['recommended']
    return {**option, **_strings(value, path, ('reason',), normalize)}


def _question(value, path, normalize):
    _fields(value, path, ('id', 'title', 'kind'), ('detail', 'options'))
    question = _strings(value, path, ('id', 'title', 'detail'), normalize)
    kind = value['kind']
    if kind not in ('single', 'multi', 'text'):
        _problem(f'{path}.kind', t('expected single, multi, or text'))
    question['kind'] = kind
    options_path = f'{path}.options'
    if 'options' in value or kind != 'text':
        options = _list(value.get('options', []), options_path, nonempty=kind != 'text')
        if kind == 'text' and options:
            _problem(options_path, t('open questions have no options'))
        options = [_option(option, f'{options_path}[{index}]', normalize) for index, option in enumerate(options)]
        if len({option['label'] for option in options}) != len(options):
            _problem(options_path, t('option labels must be unique'))
        if kind == 'single' and sum(option.get('recommended', False) for option in options) > 1:
            _problem(options_path, t('recommend at most one option for a single-choice question'))
        question['options'] = options
    return question


def _questions(value, normalize):
    _fields(value, '', ('title', 'questions'), ('detail',))
    card = _strings(value, '', ('title', 'detail'), normalize)
    questions, seen = [], set()
    for index, entry in enumerate(_list(value['questions'], 'questions', nonempty=True)):
        path = f'questions[{index}]'
        question = _question(entry, path, normalize)
        if question['id'] in seen:
            _problem(f'{path}.id', t('question IDs must be unique'))
        seen.add(question['id'])
        questions.append(question)
    return dict(card, questions=questions)


def _answers(value, card, normalize):
    _fields(value, '', ('answers',), ('note',))
    questions = {question['id']: question for question in card['questions']}
    answers, seen = [], set()
    for index, entry in enumerate(_list(value['answers'], 'answers')):
        path = f'answers[{index}]'
        _fields(entry, path, ('id',), ('choices', 'note'))
        id_ = _string(entry['id'], f'{path}.id', normalize)
        if id_ not in questions:
            _problem(f'{path}.id', t('question ID does not belong to this card'))
        if id_ in seen:
            _problem(f'{path}.id', t('answer IDs must be unique'))
        seen.add(id_)
        question = questions[id_]
        choices_path = f'{path}.choices'
        choices = [_string(choice, f'{choices_path}[{i}]', normalize)
                   for i, choice in enumerate(_list(entry.get('choices', []), choices_path))]
        if len(set(choices)) != len(choices):
            _problem(choices_path, t('choices must be unique'))
        if question['kind'] == 'single' and len(choices) > 1:
            _problem(choices_path, t('select at most one option for a single-choice question'))
        if set(choices) - {option['label'] for option in question.get('options', [])}:
            _problem(choices_path, t('choices must match options for this question'))
        note = _string(entry.get('note', ''), f'{path}.note', normalize, nonempty=False)
        answer = {'id': id_}
        if choices:
            answer['choices'] = choices
        if note:
            answer['note'] = note
        if choices or note:
            answers.append(answer)
    reply = {'answers': answers}
    if note := _string(value.get('note', ''), 'note', normalize, nonempty=False):
        reply['note'] = note
    if not answers and not note:
        _problem('', t('answer at least one question or add an overall note'))
    return reply


def read_questions(body):
    return _questions(_fence_content(body, QUESTIONS), normalize=False)


def read_answers(body, card):
    return _answers(_fence_content(body, ANSWERS), card, normalize=False)


def question_block(raw):
    return _fenced(QUESTIONS, _questions(_json(raw), normalize=True))


def answer_block(raw, card, *, structured):
    if not structured and not raw.strip(TRIM):
        raise InvalidCard(t('Response cannot be empty'))
    value = _json(raw) if structured else {'answers': [], 'note': raw}
    return _fenced(ANSWERS, _answers(value, card, normalize=True))


def _indent(text, width=4):
    """Indent continuation lines and render stored line endings as LF."""
    return text.replace('\r\n', '\n').replace('\r', '\n').replace('\n', '\n' + ' ' * width)


def prompt_text(card, language):
    with using(language):
        lines = ['### ' + _indent(card['title'], 0), '']
        if detail := card.get('detail'):
            lines.extend([_indent(detail, 0), ''])
        kinds = {'single': t('Single'), 'multi': t('Multiple'), 'text': t('Open')}
        for n, question in enumerate(card['questions'], 1):
            lines.append(t('Q{n}. {title} [{kind}]', n=n, title=_indent(question['title'], 2), kind=kinds[question['kind']]))
            if detail := question.get('detail'):
                lines.append('  ' + _indent(detail, 2))
            for option in question.get('options', []):
                label = _indent(option['label'])
                lines.append('  - ' + (t('{label} (Recommended)', label=label) if option.get('recommended') else label))
                if reason := option.get('reason'):
                    lines.append('    ' + t('Reason: {reason}', reason=_indent(reason)))
        return '\n'.join(lines)


def response_text(card, reply, language):
    answers = {answer['id']: answer for answer in reply['answers']}
    with using(language):
        lines, separator = [], t(', ')
        for n, question in enumerate(card['questions'], 1):
            if answer := answers.get(question['id']):
                choices = [_indent(label) if separator.strip() not in label and '"' not in label
                           else json.dumps(label, ensure_ascii=False) for label in answer.get('choices', [])]
                text = separator.join(choices)
                if note := answer.get('note'):
                    text = t('{choices} (Note: {note})', choices=text, note=_indent(note)) if choices else _indent(note)
                lines.append(t('Q{n} ({title}): {answer}', n=n, title=_indent(question['title']), answer=text))
        if note := reply.get('note'):
            lines.append(t('Overall: {note}', note=_indent(note)))
        return '\n'.join(lines)
