"""pytest 的进程内测试观察。xdist 的各个工作进程分别写观察。"""
import pytest

from pg_record import ONLY, SEED, Recorder, ordered, relative

record = Recorder('pytest')
protocols = 0


def parts(nodeid):
    return nodeid.split('[', 1)[0].split('::')


def group(nodes, path):
    return path + '::' + ('::'.join(nodes[1:-1]) or '(module)')


def key(item):
    return group(parts(item.nodeid), relative(str(item.path)))


@pytest.hookimpl(trylast=True)
def pytest_collection_modifyitems(config, items):
    if not (ONLY or SEED):
        return
    keep = ordered(items, key)
    kept = {id(item) for item in keep}
    config.hook.pytest_deselected(items=[item for item in items if id(item) not in kept])
    items[:] = keep


@pytest.hookimpl(hookwrapper=True, tryfirst=True)
def pytest_runtest_protocol(item, nextitem):
    global protocols
    with record.span(key(item)):
        yield
    protocols += 1


def pytest_runtest_call(item):
    record.seen(key(item), item.obj, '::'.join(parts(item.nodeid)))


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    result = yield
    if result.get_result().failed:
        record.failed.add(key(item))


def pytest_sessionfinish(session):
    record.complete = bool(protocols) and protocols == session.testscollected and not hasattr(session.config, 'workerinput')
    record.dump()
