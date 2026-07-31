<?php
declare(strict_types=1);

// Base address of the deployed inventory site. Activation links are built by
// appending to it, so the trailing slash is required.
const SITE_URL = 'https://nano.nau.edu/lims/';

// NAU's relay accepts unauthenticated mail from hosts inside the university
// network and refuses everything else, so this script must run on campus.
const SMTP_HOST = 'mailgate.nau.edu';
const SMTP_PORT = 25;

const SENDER_EMAIL = 'mpct.nano@nau.edu';
const SENDER_NAME  = 'MPaCT Lab Inventory';

function phpMailerSourcePath(): string
{
    // Production keeps PHPMailer beside lims, while local checks keep a
    // minimal copy under mail/. Supporting both avoids shipping the library
    // twice to the server.
    $sharedPath = dirname(__DIR__, 2) . '/PHPMailer/src';
    if (is_dir($sharedPath)) {
        return $sharedPath;
    }
    return __DIR__ . '/PHPMailer/src';
}

function inviteSecretFilePath(): string
{
    // The deployed path is Web/nano.nau.edu/lims/mail. Three parent levels
    // place the secret beside nano.nau.edu, outside the public document root.
    return dirname(__DIR__, 3) . '/.nano-private/lims-invite-secret';
}

function inviteSharedSecret(): string
{
    $environmentSecret = trim((string) getenv('INVITE_MAIL_SECRET'));
    if (strlen($environmentSecret) >= 32) {
        return $environmentSecret;
    }

    $path = inviteSecretFilePath();
    if (!is_readable($path)) {
        return '';
    }
    $secret = trim((string) file_get_contents($path));
    return strlen($secret) >= 32 ? $secret : '';
}
