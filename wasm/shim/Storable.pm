package Storable;  # minimal pure-Perl dclone shim
use strict; use Scalar::Util qw(blessed reftype); use Exporter 'import';
our @EXPORT = qw(); our @EXPORT_OK = qw(dclone); our $VERSION = '3.32';
sub dclone { my ($d, $seen) = (shift, shift // {}); my $r = ref $d or return $d;
  return $seen->{$d} if exists $seen->{$d};
  my $t = reftype $d; my $c;
  if ($t eq 'HASH') { $c = $seen->{$d} = {}; $c->{$_} = dclone($d->{$_}, $seen) for keys %$d }
  elsif ($t eq 'ARRAY') { $c = $seen->{$d} = []; push @$c, dclone($_, $seen) for @$d }
  elsif ($t eq 'SCALAR' || $t eq 'REF') { my $v = dclone($$d, $seen); $c = $seen->{$d} = \$v }
  else { return $d }
  my $b = blessed $d; bless $c, $b if defined $b; $c }
1;
