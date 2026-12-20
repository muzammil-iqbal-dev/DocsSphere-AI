import 'package:flutter/material.dart';

import '../../services/auth_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/visuals.dart';
import '../../workspace/workspace_controller.dart';

/// Authentication / landing screen shown before sign-in.
class AuthScreen extends StatelessWidget {
  const AuthScreen(
      {super.key, required this.controller, this.adminOnly = false});

  final WorkspaceController controller;
  final bool adminOnly;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return ColoredBox(
        color: p.surface,
        child: LayoutBuilder(builder: (context, box) {
          final wide = box.maxWidth >= 850;
          return Row(children: [
            if (wide)
              Expanded(
                  flex: 48,
                  child: Landscape(
                      portrait: true,
                      child: Padding(
                          padding: EdgeInsets.symmetric(
                              horizontal: box.maxWidth * .045,
                              vertical: box.maxHeight * .06),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const BrandLogo(),
                                SizedBox(height: box.maxHeight * .10),
                                Expanded(
                                    flex: 2,
                                    child: Align(
                                        alignment: Alignment.topLeft,
                                        child: FittedBox(
                                            fit: BoxFit.scaleDown,
                                            alignment: Alignment.topLeft,
                                            child: Text(
                                                'Your documents,\nall connected.',
                                                style: TextStyle(
                                                    fontSize:
                                                        (box.maxWidth * .036)
                                                            .clamp(36, 68),
                                                    height: 1.08,
                                                    letterSpacing: -1.7,
                                                    color: p.heroInk,
                                                    fontWeight:
                                                        FontWeight.w700))))),
                                if (box.maxHeight > 580)
                                  Text(
                                      'Find answers in your files, track important dates and keep your goals in sight.',
                                      style: TextStyle(
                                          color: p.heroSub,
                                          fontSize: 17,
                                          height: 1.5)),
                                const Spacer(flex: 7)
                              ])))),
            Expanded(
                flex: 52,
                child: Stack(children: [
                  Center(
                      child: SingleChildScrollView(
                          padding: const EdgeInsets.symmetric(
                              vertical: 55, horizontal: 24),
                          child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 400),
                              child: Reveal(
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                    if (!wide) ...[
                                      const BrandLogo(),
                                      const SizedBox(height: 32)
                                    ],
                                    _AuthForm(
                                        controller: controller,
                                        adminOnly: adminOnly)
                                  ]))))),
                  const Positioned(right: 16, top: 10, child: ThemeButton())
                ]))
          ]);
        }));
  }
}

class _AuthForm extends StatefulWidget {
  const _AuthForm({required this.controller, this.adminOnly = false});
  final WorkspaceController controller;
  final bool adminOnly;

  @override
  State<_AuthForm> createState() => _AuthFormState();
}

class _AuthFormState extends State<_AuthForm> {
  final name = TextEditingController();
  final email = TextEditingController();
  final password = TextEditingController();
  final confirm = TextEditingController();

  bool registering = false;
  bool showPass = false;
  bool loading = false;
  String? error;
  bool accountSuspended = false;
  bool showLoginOption = false; // UC01 alternative: email already registered
  bool showSignUpOption = false; // UC02 alternative: no account exists

  static const weakPasswordMessage =
      'Password is too weak. Use at least 8 characters, including a letter and a number.';

  @override
  void initState() {
    super.initState();
    registering = widget.adminOnly ? false : registering;
    final notice = widget.controller.consumeAuthNotice();
    if (notice != null) {
      error = notice.$1;
      accountSuspended = notice.$2;
    }
  }

  @override
  void dispose() {
    name.dispose();
    email.dispose();
    password.dispose();
    confirm.dispose();
    super.dispose();
  }

  void _clearState() {
    error = null;
    accountSuspended = false;
    showLoginOption = false;
    showSignUpOption = false;
  }

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Tab switcher: UC01 (Register) / UC02 (Log In)
          if (!widget.adminOnly)
            Row(
              children: [
                Expanded(
                  child: _tab('Sign In', !registering, () {
                    setState(() {
                      registering = false;
                      _clearState();
                    });
                  }),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _tab('Create Account', registering, () {
                    setState(() {
                      registering = true;
                      _clearState();
                    });
                  }),
                ),
              ],
            ),
          if (widget.adminOnly)
            Row(
              children: [
                Expanded(
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    decoration: BoxDecoration(
                      color: context.palette.primaryPale,
                      borderRadius: BorderRadius.circular(AppRadius.md),
                    ),
                    child: Center(
                      child: Text(
                        'Administrator Login',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 14,
                          color: context.palette.primary,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          const SizedBox(height: 20),
          Text(
            registering ? 'Create your account' : 'Welcome back',
            style: TextStyle(
              fontSize: 34,
              fontWeight: FontWeight.w800,
              color: context.palette.ink,
              letterSpacing: -1,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            registering
                ? 'Set up your private document workspace.'
                : 'Sign in to your DocSphereAI workspace.',
            style: TextStyle(color: context.palette.muted, fontSize: 13),
          ),
          const SizedBox(height: 18),
          if (registering) ...[
            TextField(
              controller: name,
              decoration: const InputDecoration(
                labelText: 'Full name',
                prefixIcon: Icon(Icons.person_outline, size: 20),
              ),
              textInputAction: TextInputAction.next,
              enabled: !loading,
            ),
            const SizedBox(height: 12),
          ],
          TextField(
            controller: email,
            decoration: const InputDecoration(
              labelText: 'Email address',
              prefixIcon: Icon(Icons.email_outlined, size: 20),
            ),
            keyboardType: TextInputType.emailAddress,
            textInputAction: TextInputAction.next,
            enabled: !loading,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: password,
            obscureText: !showPass,
            decoration: InputDecoration(
              labelText: 'Password',
              prefixIcon: const Icon(Icons.lock_outline, size: 20),
              suffixIcon: IconButton(
                tooltip: showPass ? 'Hide password' : 'Show password',
                onPressed: () => setState(() => showPass = !showPass),
                icon: Icon(
                  showPass
                      ? Icons.visibility_off_outlined
                      : Icons.visibility_outlined,
                  size: 20,
                ),
              ),
            ),
            textInputAction:
                registering ? TextInputAction.next : TextInputAction.done,
            enabled: !loading,
            onSubmitted: registering ? null : (_) => _submit(),
          ),
          if (registering) ...[
            const SizedBox(height: 6),
            Text('Use at least 8 characters with a letter and a number.',
                style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: 12),
            TextField(
              controller: confirm,
              obscureText: true,
              decoration: const InputDecoration(
                labelText: 'Confirm password',
                prefixIcon: Icon(Icons.lock_reset_outlined, size: 20),
              ),
              enabled: !loading,
              onSubmitted: (_) => _submit(),
            ),
          ],
          if (error != null) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: context.palette.danger.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(AppRadius.sm),
                border: Border.all(
                    color: context.palette.danger.withValues(alpha: 0.2)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        accountSuspended ? Icons.block : Icons.error_outline,
                        size: 16,
                        color: context.palette.danger,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          error!,
                          style: TextStyle(
                            color: context.palette.danger,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (showLoginOption) ...[
                    const SizedBox(height: 6),
                    TextButton(
                      style: TextButton.styleFrom(
                        padding: EdgeInsets.zero,
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      onPressed: () {
                        setState(() {
                          registering = false;
                          _clearState();
                        });
                      },
                      child: const Text('Go to Sign In'),
                    ),
                  ],
                  if (showSignUpOption) ...[
                    const SizedBox(height: 6),
                    TextButton(
                      style: TextButton.styleFrom(
                        padding: EdgeInsets.zero,
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      onPressed: () {
                        setState(() {
                          registering = true;
                          _clearState();
                        });
                      },
                      child: const Text('Go to Create Account'),
                    ),
                  ],
                ],
              ),
            ),
          ],
          const SizedBox(height: 18),
          FilledButton(
            onPressed: loading ? null : _submit,
            child: loading
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
                    ),
                  )
                : Text(registering ? 'Create Account' : 'Sign In'),
          ),
          if (!widget.adminOnly) ...[
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                onPressed: loading ? null : () => _loginDemo(asAdmin: false),
                icon: const Icon(Icons.person, size: 16),
                label: const Text('Open Owner demo'),
              ),
            ),
            const SizedBox(height: 10),
            Text(
              'Administrators sign in above with their provisioned Admin credentials. Public sign-up creates Document Owner workspaces only.',
              textAlign: TextAlign.center,
              style: TextStyle(
                  color: context.palette.muted, fontSize: 11, height: 1.4),
            ),
          ],
        ],
      );

  Widget _tab(String label, bool active, VoidCallback onTap) => InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: AnimatedContainer(
          duration: context.reduceMotion ? Duration.zero : LayoutTokens.fast,
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: active ? context.palette.primaryPale : Colors.transparent,
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Center(
            child: Text(
              label,
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 14,
                color: active ? context.palette.primary : context.palette.muted,
              ),
            ),
          ),
        ),
      );

  // UC01, UC02: Submit form action
  Future<void> _submit() async {
    final mail = email.text.trim().toLowerCase();
    final pass = password.text;

    // UC01: Register Account Flow
    if (registering) {
      if (widget.adminOnly) {
        setState(() => error =
            'Account creation is unavailable on the Administrator login route.');
        return;
      }
      if (name.text.trim().length < 2) {
        setState(() => error = 'Please enter your full name.');
        return;
      }
      if (!RegExp(r'^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$')
          .hasMatch(mail)) {
        setState(() => error = 'Please enter a valid email address.');
        return;
      }
      if (pass.length < 8 ||
          !RegExp(r'[A-Za-z]').hasMatch(pass) ||
          !RegExp(r'\d').hasMatch(pass)) {
        setState(() => error = weakPasswordMessage);
        return;
      }
      if (pass != confirm.text) {
        setState(() => error = 'Passwords do not match. Please verify.');
        return;
      }

      setState(() {
        loading = true;
        _clearState();
      });

      final result = await AuthService.register(
        fullName: name.text.trim(),
        email: mail,
        password: pass,
        confirmPassword: confirm.text,
      );

      setState(() => loading = false);

      if (result.success && result.session != null) {
        widget.controller.toast('Account created. Welcome to DocSphereAI!');
        widget.controller.applySession(result.session!);
      } else {
        setState(() {
          error = result.errorMessage ?? 'Registration failed.';
          showLoginOption = result.isAlreadyRegistered;
        });
      }
      return;
    }

    // UC02: Log In Flow
    if (mail.isEmpty) {
      setState(() => error = 'Please enter your email address.');
      return;
    }
    if (pass.isEmpty) {
      setState(() => error = 'Please enter your password.');
      return;
    }

    setState(() {
      loading = true;
      _clearState();
    });

    final result = await AuthService.login(
      email: mail,
      password: pass,
    );

    setState(() => loading = false);

    if (result.success && result.session != null) {
      if (widget.adminOnly && !result.session!.isAdmin) {
        await AuthService.logout();
        setState(() {
          error =
              'Access denied. This URL accepts Administrator accounts only.';
          accountSuspended = false;
        });
        return;
      }

      widget.controller.toast('Signed in successfully.');
      widget.controller.applySession(result.session!);
    } else {
      setState(() {
        error = result.errorMessage ??
            'Login failed. Please check your credentials.';
        showSignUpOption = result.isNoAccount;
        accountSuspended = result.isSuspended;
      });
    }
  }

  // Quick access authentication via real backend API
  Future<void> _loginDemo({required bool asAdmin}) async {
    setState(() {
      loading = true;
      _clearState();
    });

    final mail = asAdmin ? 'admin@docsphere.ai' : 'demo.owner@docsphere.ai';
    final pass = asAdmin ? 'Admin@DocSphere2026' : 'Owner@DocSphere2026';

    final result = await AuthService.login(
      email: mail,
      password: pass,
    );

    setState(() => loading = false);

    if (result.success && result.session != null) {
      widget.controller.toast(
        asAdmin
            ? 'Signed in as Administrator (verified via backend).'
            : 'Signed in as Demo Document Owner (verified via backend).',
      );
      widget.controller.applySession(result.session!);
    } else {
      setState(() {
        error = result.errorMessage ??
            'Authentication failed. Please verify the backend is running.';
        showSignUpOption = result.isNoAccount;
        accountSuspended = result.isSuspended;
      });
    }
  }
}
