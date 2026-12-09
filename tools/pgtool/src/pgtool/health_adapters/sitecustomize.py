"""unittest 适配器，以及解释器原有 sitecustomize 的接续入口。"""
import importlib.machinery
import importlib.util
import os
import sys


def _patch(unittest):
    import atexit
    import pg_record
    from pg_record import ONLY, SEED, Recorder, ordered, relative

    if ONLY and ONLY.endswith('::(module)'):
        pg_record.ONLY = ONLY.split('::', 1)[0]

    recorder = Recorder('unittest')
    atexit.register(recorder.dump)
    result_class, suite_class = unittest.TestResult, unittest.TestSuite

    def module_path(module):
        path = getattr(sys.modules.get(module), '__file__', None)
        return relative(path) if path else module

    def group(cls):
        return module_path(cls.__module__) + '::' + cls.__qualname__

    start, stop = result_class.startTest, result_class.stopTest

    def start_test(result, test):
        item = group(type(test))
        result._pg_started = recorder.now()
        name = getattr(test, '_testMethodName', '')
        recorder.seen(item, getattr(test, name, None), test.id())
        return start(result, test)

    def stop_test(result, test):
        began = getattr(result, '_pg_started', None)
        if began:
            recorder.add(group(type(test)), [end - old for end, old in zip(recorder.now(), began)])
        return stop(result, test)

    def failed(original):
        def record(result, test, *args):
            if isinstance(test, unittest.TestCase):
                if original.__name__ != 'addSubTest' or args[-1] is not None:
                    recorder.failed.add(group(type(test)))
            elif getattr(result, '_pg_fixture', None):
                recorder.failed.add(result._pg_fixture)
            return original(result, test, *args)
        return record

    def fixture(original, pick):
        def record(suite, *args):
            result = args[-1]
            item = pick(suite, *args)
            if not item:
                return original(suite, *args)
            previous = getattr(result, '_pg_fixture', None)
            result._pg_fixture = item
            try:
                with recorder.span(item):
                    return original(suite, *args)
            finally:
                result._pg_fixture = previous
        return record

    def previous_class(result):
        return getattr(result, '_previousTestClass', None)

    def entering_class(suite, test, result):
        return group(type(test)) if type(test) != previous_class(result) else None

    def leaving_class(suite, test, result):
        cls = previous_class(result)
        return group(cls) if cls and cls != type(test) else None

    def entering_module(suite, test, result):
        module = type(test).__module__
        return module_path(module) + '::(module)' if module != suite._get_previous_module(result) else None

    def leaving_module(suite, result):
        module = suite._get_previous_module(result)
        return module_path(module) + '::(module)' if module else None

    result_class.startTest, result_class.stopTest = start_test, stop_test
    for name in ('addFailure', 'addError', 'addSubTest'):
        setattr(result_class, name, failed(getattr(result_class, name)))
    for name, label in (('_handleClassSetUp', entering_class), ('_tearDownPreviousClass', leaving_class),
                        ('_handleModuleFixture', entering_module), ('_handleModuleTearDown', leaving_module)):
        setattr(suite_class, name, fixture(getattr(suite_class, name), label))

    def cases(suite):
        for test in suite:
            if isinstance(test, unittest.TestSuite):
                yield from cases(test)
            else:
                yield test

    run = unittest.TextTestRunner.run

    def run_suite(runner, suite):
        if ONLY or SEED:
            suite = suite_class(ordered(list(cases(suite)), lambda test: group(type(test))))
        expected = suite.countTestCases()
        result = run(runner, suite)
        recorder.complete = bool(expected) and result.testsRun == expected
        return result

    unittest.TextTestRunner.run = run_suite


class _UnittestFinder:
    def find_spec(self, name, path=None, target=None):
        if name != 'unittest' or self.busy:
            return None
        self.busy = True
        try:
            spec = importlib.util.find_spec(name)
        finally:
            self.busy = False
        if spec is None:
            return None
        run = spec.loader.exec_module

        def load(module):
            run(module)
            _patch(module)

        spec.loader.exec_module = load
        return spec

    busy = False


if os.environ.get('PG_HEALTH_DIR') and os.environ.get('PG_HEALTH_PYTHON') == 'unittest':
    sys.meta_path.insert(0, _UnittestFinder())

_here = os.path.realpath(os.path.dirname(__file__))
_original = importlib.machinery.PathFinder.find_spec('sitecustomize', [p for p in sys.path if os.path.realpath(p) != _here])
if _original is not None:
    _original.loader.exec_module(importlib.util.module_from_spec(_original))
